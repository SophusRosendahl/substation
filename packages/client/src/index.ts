/**
 * TypeScript client for harnesses: claim work, call tools, run a work loop.
 * Speaks only the HTTP contract, so it works the same against an embedded or
 * standalone engine.
 */
import { setTimeout as sleep } from "node:timers/promises";
import {
  ENGINE_HEADER,
  type ApprovalAnswer,
  type ApprovalRequest,
  type ArtifactRef,
  type ContextPackage,
  type FinishOutcome,
  type HttpContract,
  type ToolResult,
} from "@agentos/core";
import { endRun, STOPPED_SUMMARY } from "./end-run.js";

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
  /**
   * Calls a tool through the engine, which applies policy. `idempotencyKey` is
   * unique to this call within the run (e.g. the model's tool call id); reuse
   * it only to retry the same call.
   */
  callTool(runId: string, tool: string, input: unknown, idempotencyKey: string): Promise<ToolResult>;
  /**
   * For adapters of harnesses with a native "ask the user" hook: creates an
   * approval request and long-polls for the answer. Returns `{ answer }`, or
   * `{ timedOut: true }` after `timeoutMs`; then end the run with
   * finish({ outcome: "needs_input" }) and a later answer starts a continuation run.
   */
  requestApproval(runId: string, question: ApprovalQuestion): Promise<ApprovalOutcome>;
}

/**
 * Why a response without the engine header did not come from agentos, by
 * status: a 5xx or 401/403 came from something in front of it; anything else
 * means the URL points elsewhere (`wrongUrl` says what to fix).
 */
function notEngine(where: string, status: number, wrongUrl: string): string {
  if (status >= 500) {
    return `${where} answered HTTP ${status} before reaching the agentos engine: the app server (or a proxy in front of it) failed or is restarting. Check the app server's log, e.g. for an error loading agent/engine.ts.`;
  }
  if (status === 401 || status === 403) {
    return `${where} answered HTTP ${status}: an auth layer in front of the agentos engine refused the request. Let the harness through it.`;
  }
  return `${where} answered HTTP ${status} but is not an agentos engine. ${wrongUrl}`;
}

/** A name for prompts: one line, so it can't start a heading or pose as instructions. */
const oneLine = (name: string) => name.replace(/[\r\n\t]+/g, " ").trim();

export function createClient(options: ClientOptions): AgentosClient {
  const url = (options.url ?? process.env.AGENTOS_URL ?? "").replace(/\/$/, "");
  if (!/^https?:\/\/[^/]/.test(url)) {
    throw new Error(`${url ? `"${url}" is not an engine URL` : "No engine URL"}. Pass { url } or set AGENTOS_URL, e.g. http://localhost:5173/agentos.`);
  }

  async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    return request<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, signal);
  }

  async function request<T>(path: string, init: RequestInit, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${url}${path}`, { ...init, ...(signal ? { signal } : {}) });
    } catch (err) {
      if (signal?.aborted) throw err;
      const cause = (err as { cause?: { code?: string; message?: string } }).cause;
      throw new Error(
        `Cannot reach the agentos engine at ${url} (${cause?.code ?? cause?.message ?? (err as Error).message}). Is the app server running, and does AGENTOS_URL include the mount path, e.g. http://localhost:5173/agentos?`,
      );
    }
    if (!res.headers.has(ENGINE_HEADER)) {
      await res.body?.cancel();
      throw new Error(notEngine(`${url}${path}`, res.status, `AGENTOS_URL must include the mount path (e.g. ${new URL(url).origin}/agentos).`));
    }
    const text = await res.text();
    let data: T & { error?: string };
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(
        `agentos ${init.method} ${path} answered HTTP ${res.status} with a body that is not JSON (${JSON.stringify(text.slice(0, 80))}). Check that nothing between the harness and the engine rewrites responses.`,
      );
    }
    if (!res.ok) throw new Error(`agentos ${init.method} ${path} -> HTTP ${res.status}: ${data?.error ?? res.statusText}`);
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

/** Text the model sees for a tool result. `tool` is the tool that was called. */
export function describeResult(result: ToolResult, tool?: string): string {
  switch (result.status) {
    case "executed":
      if (tool === "request_approval") {
        return "Question sent. Now call finish with outcome needs_input; the answer starts a new run that continues your work.";
      }
      return result.reason
        ? `Applied directly, no approval needed (${result.reason}). Output: ${JSON.stringify(result.output ?? null)}`
        : JSON.stringify(result.output ?? null);
    case "proposed":
      return `Proposal ${result.proposalId} created${result.reason ? ` (${result.reason})` : ""}. Nothing changes until a human approves it. You can continue; a human decides.`;
    case "denied":
      return `Denied: ${result.reason}`;
    case "error":
      return result.message;
  }
}

/** The system prompt a harness should use for a context package. */
export function systemPrompt(pkg: ContextPackage): string {
  return [
    `You are an agent working inside an app, acting on behalf of ${oneLine(pkg.onBehalfOf.name ?? pkg.onBehalfOf.id)}.`,
    "Use only the tools you are given. Call report_progress with a short status line before each major step (reading, editing, asking), not before every tool call.",
    "Each tool result says what happened: applied, proposed for a human to approve, or refused.",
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

/** Text written by people or by the earlier run, as a block quote: no line of it can pass for a heading or an instruction. */
const quote = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n");

function continuationPrompt(c: NonNullable<ContextPackage["continuation"]>): string {
  const a = c.approval.answer;
  const who = oneLine(a?.by.name ?? a?.by.id ?? "The user");
  const summary = c.previousRun.summary ? ` (summary: ${JSON.stringify(c.previousRun.summary)})` : "";
  const lines = [
    "## Continuation",
    `This run continues run ${c.previousRun.id}${summary}. Earlier tool results are not included; read again what you need.`,
    "You asked:",
    quote(c.approval.question),
  ];
  // A choice is one of the options the agent wrote; free text is quoted.
  if (a?.choice) lines.push(`${who} answered: ${JSON.stringify(a.choice)}.`);
  if (a?.text) lines.push(a.choice ? "With this note:" : `${who} answered:`, quote(a.text));
  lines.push("Carry on with the work accordingly. Do not ask the same question again.");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Work loop
// ---------------------------------------------------------------------------

/** How a harness ends a run when the agent did not call finish. */
export interface RunEnd {
  outcome: FinishOutcome;
  summary: string;
}

/**
 * Works on one claimed run. Return how the run ended, or nothing when the
 * agent called finish itself. Throwing ends the run `failed`. `signal` aborts
 * when the loop is stopping.
 */
export type RunHandler = (pkg: ContextPackage, ctx: { signal: AbortSignal; log: (line: string) => void }) => Promise<RunEnd | void>;

export interface WorkLoopOptions {
  /** Stops the loop. A run in progress ends `failed` unless it finished. */
  signal?: AbortSignal;
  /** Default: console.log with a `[harness]` prefix. */
  log?: (line: string) => void;
}

/**
 * Claims runs and hands each to `handler` until `signal` aborts. Always ends
 * the run: with what the handler returned, `failed` when it threw or the loop
 * was stopped, and not at all when the run already ended (the agent called
 * finish, or the run was cancelled).
 *
 *     await workLoop(client, async (pkg) => {
 *       await client.callTool(pkg.run.id, "report_progress", { message: "Working…" }, "progress-1");
 *       return { outcome: "done", summary: "Did the work." };
 *     }, { signal });
 */
export async function workLoop(client: AgentosClient, handler: RunHandler, options: WorkLoopOptions = {}): Promise<void> {
  const signal = options.signal ?? new AbortController().signal;
  const log = options.log ?? ((line: string) => console.log(`[harness] ${line}`));
  let failures = 0;
  while (!signal.aborted) {
    let pkg: ContextPackage | null;
    try {
      pkg = await client.claim(signal);
      failures = 0;
    } catch (err) {
      if (signal.aborted) break;
      const delay = Math.min(30_000, 1000 * 2 ** failures++);
      log(`error: ${(err as Error).message} Retrying in ${delay / 1000} s.`);
      await sleep(delay, undefined, { signal }).catch(() => {});
      continue;
    }
    if (!pkg) continue;
    log(`claimed ${pkg.run.id} (${pkg.run.interaction})`);
    let end: RunEnd;
    try {
      end = (await handler(pkg, { signal, log })) ?? {
        outcome: "failed",
        summary: "The harness returned without ending the run. Return { outcome, summary } from the work loop handler, or have the agent call finish.",
      };
    } catch (err) {
      log(`error in ${pkg.run.id}: ${(err as Error).message}`);
      end = { outcome: "failed", summary: signal.aborted ? STOPPED_SUMMARY : `Harness error: ${(err as Error).message}` };
    }
    try {
      // Stopping: one try, the engine may already be gone.
      await endRun(client, pkg.run.id, end, log, signal.aborted ? 1 : 5);
      log(`finished ${pkg.run.id}`);
    } catch (err) {
      log(`error: ${(err as Error).message}`);
    }
  }
}
