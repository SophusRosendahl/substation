/**
 * TypeScript client for harnesses: claim work, call tools. Speaks only the
 * HTTP contract, so it works the same against an embedded or standalone engine.
 */
import type { ApprovalAnswer, ApprovalRequest, ArtifactRef, ContextPackage, HttpContract, ToolResult } from "@agentos/core";

/** Default time a harness waits for a human's answer before ending the run `needs_input`. */
export const DEFAULT_APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;

export interface ApprovalQuestion {
  question: string;
  /** Buttons in the UI; free text if absent. */
  options?: string[];
  /** Where the UI shows it. Defaults to the artifact the run is about. */
  target?: ArtifactRef;
  /** How long to wait for an answer. Default 10 minutes. The request stays pending after a timeout. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type ApprovalOutcome =
  | { answer: ApprovalAnswer; approval: ApprovalRequest }
  | { timedOut: true; approval: ApprovalRequest };

export interface ClientOptions {
  /** Engine URL including the mount path, e.g. `http://localhost:5173/agentos`. Default: $AGENTOS_URL. */
  url?: string;
  /** Name of this harness, recorded on claimed runs. */
  harness: string;
  /** Only claim runs of these interactions. */
  interactions?: string[];
}

export interface AgentosClient {
  /** Long-polls for a run. Returns null when nothing was queued in time; call again. */
  claim(signal?: AbortSignal): Promise<ContextPackage | null>;
  /** Calls a tool through the engine, which applies policy. Use the model's tool call id as the key. */
  callTool(runId: string, tool: string, input: unknown, idempotencyKey: string): Promise<ToolResult>;
  /**
   * For adapters of harnesses with a native "ask the user" hook: creates an
   * approval request and long-polls for the answer. Returns `{ answer }`, or
   * `{ timedOut: true }` after `timeoutMs`; then end the run with
   * finish({ outcome: "needs_input" }) and a later answer starts a continuation run.
   */
  requestApproval(runId: string, question: ApprovalQuestion): Promise<ApprovalOutcome>;
}

export function createClient(options: ClientOptions): AgentosClient {
  const url = (options.url ?? process.env.AGENTOS_URL ?? "").replace(/\/$/, "");
  if (!url) {
    throw new Error("No engine URL. Pass { url } or set AGENTOS_URL, e.g. http://localhost:5173/agentos.");
  }

  async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    return request<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, signal);
  }

  async function request<T>(path: string, init: RequestInit, signal?: AbortSignal): Promise<T> {
    const res = await fetch(`${url}${path}`, { ...init, ...(signal ? { signal } : {}) });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(`agentos ${path} -> ${res.status}: ${data.error ?? res.statusText}`);
    return data;
  }

  return {
    claim: (signal) => {
      const body: HttpContract["POST /runs/claim"]["body"] = { harness: options.harness };
      if (options.interactions) body.interactions = options.interactions;
      return post<ContextPackage | null>("/runs/claim", body, signal);
    },
    callTool: (runId, tool, input, idempotencyKey) => {
      const body: HttpContract["POST /runs/:runId/tools/:tool"]["body"] = { input, idempotencyKey };
      return post<ToolResult>(`/runs/${encodeURIComponent(runId)}/tools/${encodeURIComponent(tool)}`, body);
    },
    async requestApproval(runId, { timeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS, signal, ...question }) {
      const body: HttpContract["POST /runs/:runId/approvals"]["body"] = { question: question.question };
      if (question.options) body.options = question.options;
      if (question.target) body.target = question.target;
      let approval = await post<ApprovalRequest>(`/runs/${encodeURIComponent(runId)}/approvals`, body, signal);
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        if (approval.status === "answered" && approval.answer) return { answer: approval.answer, approval };
        const remaining = deadline - Date.now();
        if (approval.status === "expired" || remaining <= 0 || signal?.aborted) return { timedOut: true, approval };
        const wait = Math.min(remaining, 30_000);
        approval = await request<ApprovalRequest>(`/approvals/${encodeURIComponent(approval.id)}?wait=${wait}`, { method: "GET" }, signal);
      }
    },
  };
}

/** Text the model sees for a tool result. */
export function describeResult(result: ToolResult): string {
  switch (result.status) {
    case "executed":
      return JSON.stringify(result.output ?? null);
    case "proposed":
      return `Proposal ${result.proposalId} created. A human will review it; do not wait for approval, continue with your task.`;
    case "denied":
      return `Denied: ${result.reason}`;
    case "error":
      return `Error: ${result.message}`;
  }
}

/** The system prompt a harness should use for a context package. */
export function systemPrompt(pkg: ContextPackage): string {
  return [
    `You are an agent working inside an app, acting on behalf of ${pkg.onBehalfOf.name ?? pkg.onBehalfOf.id}.`,
    "Use only the tools you are given. Call report_progress with a short status line before each step.",
    "When you are done, call finish with an outcome and a one-sentence summary.",
    "",
    "## Instructions",
    pkg.instructions,
    "",
    "## Context",
    ...Object.entries(pkg.context).map(([name, value]) => `### ${name}\n${JSON.stringify(value, null, 2)}`),
    ...(pkg.continuation ? ["", continuationPrompt(pkg.continuation)] : []),
  ].join("\n");
}

function continuationPrompt(c: NonNullable<ContextPackage["continuation"]>): string {
  const a = c.approval.answer;
  const answer = [a?.choice && `"${a.choice}"`, a?.text && `"${a.text}"`].filter(Boolean).join(" with the note ");
  return [
    "## Continuation",
    `This run continues run ${c.previousRun.id}${c.previousRun.summary ? ` ("${c.previousRun.summary}")` : ""}.`,
    `You asked: "${c.approval.question}"`,
    `${a?.by.name ?? a?.by.id ?? "The user"} answered: ${answer || "(no answer)"}.`,
    "Carry on with the work accordingly. Do not ask the same question again.",
  ].join("\n");
}
