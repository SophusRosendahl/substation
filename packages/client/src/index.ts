/**
 * TypeScript client for harnesses: claim work, call tools, run a work loop.
 * Speaks only the HTTP contract, so it works the same against an embedded or
 * standalone engine.
 */
import { setTimeout as sleep } from "node:timers/promises";
import {
  CONTRACT_VERSION,
  ENGINE_HEADER,
  type ApprovalAnswer,
  type ApprovalRequest,
  type ArtifactRef,
  type ContextPackage,
  type FinishOutcome,
  type HttpContract,
  type RunStatus,
  type ToolResult,
} from "@substation-ai/core";
import { endRun, STOPPED_SUMMARY } from "./session.js";

export { runSession, STOPPED_SUMMARY, type RunSession, type SessionEnd } from "./session.js";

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
  /** Engine URL including the mount path, e.g. `http://localhost:5173/substation`. Default: $SUBSTATION_URL. */
  url?: string;
  /** Sent as `Authorization: Bearer <token>`, for an engine whose `identify` checks it. Default: $SUBSTATION_TOKEN. */
  token?: string;
  /** Name of this harness, recorded on claimed runs. */
  harness: string;
  /** Only claim runs of these interactions. */
  interactions?: string[];
  /**
   * The harness's own "ask the user" tool, e.g. `AskUserQuestion`. The engine
   * then leaves `request_approval` out and tells the agent to ask with it;
   * the adapter maps it to `requestApproval`. Omit when the harness has none.
   */
  ask?: string;
  /**
   * The adapter can give the agent a new user message in the same run (Pi, the
   * Claude Agent SDK): new input of the run's group then reaches the running
   * agent instead of waiting for the next run. Set it only for an adapter that
   * handles `SessionEnd.next`.
   */
  midRun?: boolean;
}

export interface SubstationClient {
  /** Long-polls for a run. Returns null when nothing was queued in time; call again. */
  claim(signal?: AbortSignal): Promise<ContextPackage | null>;
  /**
   * Calls a tool through the engine, which applies policy. `idempotencyKey` is
   * unique to this call within the run (e.g. the model's tool call id); reuse
   * it only to retry the same call. Retries by itself, with the same key, while
   * the engine can't be reached (about 3.5 s), then throws.
   */
  callTool(runId: string, tool: string, input: unknown, idempotencyKey: string): Promise<ToolResult>;
  /** Renews the run's lease while the model works; `workLoop` sends it every 30 s. Says whether the run is still active. */
  heartbeat(runId: string): Promise<{ status: RunStatus; active: boolean }>;
  /**
   * For adapters of harnesses with a native "ask the user" hook: creates an
   * approval request and long-polls for the answer. Returns `{ answer }`, or
   * `{ timedOut: true }` after `timeoutMs`; then end the run with
   * finish({ outcome: "needs_input" }) and a later answer starts a continuation run.
   */
  requestApproval(runId: string, question: ApprovalQuestion): Promise<ApprovalOutcome>;
}

/**
 * Why a response without the engine header did not come from Substation, by
 * status: a 5xx or 401/403 came from something in front of it; anything else
 * means the URL points elsewhere (`wrongUrl` says what to fix).
 */
function notEngine(where: string, status: number, wrongUrl: string): string {
  if (status >= 500) {
    return `${where} answered HTTP ${status} before reaching the Substation engine: the app server (or a proxy in front of it) failed or is restarting. Check the app server's log, e.g. for an error loading agent/engine.ts.`;
  }
  if (status === 401 || status === 403) {
    return `${where} answered HTTP ${status}: an auth layer in front of the Substation engine refused the request. Let the harness through it.`;
  }
  return `${where} answered HTTP ${status} but is not a Substation engine. ${wrongUrl}`;
}


/** Tries per tool call when the engine can't be reached (0.5, 1, 2 s apart). */
const TOOL_CALL_ATTEMPTS = 4;
const RETRYABLE = Symbol("retryable");
const retryable = (err: Error) => Object.assign(err, { [RETRYABLE]: true });
const isRetryable = (err: unknown) => !!(err as { [RETRYABLE]?: boolean } | undefined)?.[RETRYABLE];

export function createClient(options: ClientOptions): SubstationClient {
  const url = (options.url ?? process.env.SUBSTATION_URL ?? "").replace(/\/$/, "");
  if (!/^https?:\/\/[^/]/.test(url)) {
    throw new Error(`${url ? `"${url}" is not an engine URL` : "No engine URL"}. Pass { url } or set SUBSTATION_URL, e.g. http://localhost:5173/substation.`);
  }

  const token = options.token ?? process.env.SUBSTATION_TOKEN;
  const auth: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};

  async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    return request<T>(path, { method: "POST", headers: { "content-type": "application/json", ...auth }, body: JSON.stringify(body) }, signal);
  }

  async function request<T>(path: string, init: RequestInit, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${url}${path}`, { ...init, headers: { ...auth, ...(init.headers as Record<string, string>) }, ...(signal ? { signal } : {}) });
    } catch (err) {
      if (signal?.aborted) throw err;
      const cause = (err as { cause?: { code?: string; message?: string } }).cause;
      throw retryable(
        new Error(
          `Cannot reach the Substation engine at ${url} (${cause?.code ?? cause?.message ?? (err as Error).message}). Is the app server running, and does SUBSTATION_URL include the mount path, e.g. http://localhost:5173/substation?`,
        ),
      );
    }
    if (!res.headers.has(ENGINE_HEADER)) {
      await res.body?.cancel();
      throw new Error(notEngine(`${url}${path}`, res.status, `SUBSTATION_URL must include the mount path (e.g. ${new URL(url).origin}/substation).`));
    }
    if (res.headers.get(ENGINE_HEADER) !== CONTRACT_VERSION) {
      await res.body?.cancel();
      throw new Error(`The engine at ${url} speaks contract version ${res.headers.get(ENGINE_HEADER)}; this client speaks ${CONTRACT_VERSION}. Use the same Substation version for the engine and @substation-ai/client.`);
    }
    const text = await res.text();
    let data: T & { error?: string };
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(
        `substation ${init.method} ${path} answered HTTP ${res.status} with a body that is not JSON (${JSON.stringify(text.slice(0, 80))}). Check that nothing between the harness and the engine rewrites responses.`,
      );
    }
    if (!res.ok) {
      const err = new Error(`substation ${init.method} ${path} -> HTTP ${res.status}: ${data?.error ?? res.statusText}`);
      // 503: the engine is closed for a moment (a dev reload); 502/504: a proxy lost it.
      throw [502, 503, 504].includes(res.status) ? retryable(err) : err;
    }
    return data;
  }

  /**
   * A tool call, retried with the same idempotency key when the engine can't be
   * reached: the engine replays a call it already ran, so a retry never applies a change twice.
   */
  async function callTool(runId: string, tool: string, input: unknown, idempotencyKey: string): Promise<ToolResult> {
    const body: HttpContract["POST /runs/:runId/tools/:tool"]["body"] = { input, idempotencyKey };
    const path = `/runs/${encodeURIComponent(runId)}/tools/${encodeURIComponent(tool)}`;
    for (let attempt = 1; ; attempt++) {
      try {
        return await post<ToolResult>(path, body);
      } catch (err) {
        if (!isRetryable(err) || attempt >= TOOL_CALL_ATTEMPTS) throw err;
        await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
      }
    }
  }

  return {
    claim: (signal) => {
      const body: HttpContract["POST /runs/claim"]["body"] = { harness: options.harness };
      if (options.interactions) body.interactions = options.interactions;
      if (options.ask) body.ask = options.ask;
      if (options.midRun) body.midRun = true;
      return post<ContextPackage | null>("/runs/claim", body, signal);
    },
    callTool,
    heartbeat: (runId) => post(`/runs/${encodeURIComponent(runId)}/heartbeat`, {}),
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
  /** How often to renew the lease of the run being handled. Default 30 s; keep it well under the engine's `runTimeoutMs`. */
  heartbeatMs?: number;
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
export async function workLoop(client: SubstationClient, handler: RunHandler, options: WorkLoopOptions = {}): Promise<void> {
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
    const runId = pkg.run.id;
    // Renew the lease while the model thinks between tool calls.
    const beat = setInterval(() => void client.heartbeat(runId).catch((err) => log(`heartbeat for ${runId} failed: ${(err as Error).message}`)), options.heartbeatMs ?? 30_000);
    let end: RunEnd;
    try {
      end = (await handler(pkg, { signal, log })) ?? {
        outcome: "failed",
        summary: "The harness returned without ending the run. Return { outcome, summary } from the work loop handler, or have the agent call finish.",
      };
    } catch (err) {
      log(`error in ${pkg.run.id}: ${(err as Error).message}`);
      end = { outcome: "failed", summary: signal.aborted ? STOPPED_SUMMARY : `Harness error: ${(err as Error).message}` };
    } finally {
      clearInterval(beat);
    }
    try {
      // Stopping: one try, the engine may already be gone.
      const result = await endRun(client, pkg.run.id, end, log, signal.aborted ? 1 : 5);
      if (result.status === "error" && result.code === "new_input") {
        // The agent is gone, so nobody can handle it: say so where people see the run.
        log(`new input for ${pkg.run.id} arrived after its agent stopped`);
        const summary = `New input arrived after the agent had stopped, so it was not handled. Mention the agent again. (${end.summary})`;
        await endRun(client, pkg.run.id, { outcome: "failed", summary: summary.slice(0, 500) }, log, signal.aborted ? 1 : 5, `${pkg.run.id}:harness-finish:late`);
      }
      log(`finished ${pkg.run.id}`);
    } catch (err) {
      log(`error: ${(err as Error).message}`);
    }
  }
}
