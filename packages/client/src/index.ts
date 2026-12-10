/**
 * TypeScript client for harnesses: claim work, call tools. Speaks only the
 * HTTP contract, so it works the same against an embedded or standalone engine.
 */
import type { ContextPackage, HttpContract, ToolResult } from "@agentos/core";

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
}

export function createClient(options: ClientOptions): AgentosClient {
  const url = (options.url ?? process.env.AGENTOS_URL ?? "").replace(/\/$/, "");
  if (!url) {
    throw new Error("No engine URL. Pass { url } or set AGENTOS_URL, e.g. http://localhost:5173/agentos.");
  }

  async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const res = await fetch(`${url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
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
  ].join("\n");
}
