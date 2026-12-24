/**
 * One run, from the adapter's side: what every adapter needs to know about a
 * run while its agent works, and how to end it. Adapters differ in how they
 * talk to their harness; this part is the same for all of them.
 */
import { setTimeout as sleep } from "node:timers/promises";
import type { ContextPackage, ToolResult } from "@substation-ai/core";
import type { SubstationClient, RunEnd } from "./index.js";

/** How `session.end()` came out. */
export type SessionEnd =
  /** New input arrived: give `text` to the agent as the next user message, then call `end` again when it stops. */
  | { next: string }
  /** The run is over. */
  | { ended: true }
  /** The engine could not be reached: return `end` from the work loop handler, which keeps trying it. */
  | { unreachable: RunEnd };

export interface RunSession {
  readonly runId: string;
  /** finish went through: the agent ended the run. */
  readonly finished: boolean;
  /** The engine said the run is no longer active (e.g. cancelled): stop the agent. */
  readonly ended: boolean;
  /** A question is pending (request_approval, or a native ask hook that timed out). */
  readonly asked: boolean;
  /** finished or ended: stop the agent. */
  readonly over: boolean;
  /**
   * Calls a tool through the engine. `callId` is the model's tool call id (the
   * idempotency key); without one, a per-tool counter stands in.
   */
  call(tool: string, input: unknown, callId?: string): Promise<ToolResult>;
  /** A native ask hook timed out: the run ends needs_input, and the answer starts a continuation run. */
  markAsked(): void;
  /**
   * Ends a run the agent stopped without finishing: `needs_input` if it asked,
   * `failed` with `problem`, else `done` with its last `text`. Returns `next`
   * when new input arrived for the agent (only for a harness that claimed
   * with midRun), and does nothing when the run is already over.
   */
  end(stop: { text?: string; problem?: string }, options?: { attempts?: number }): Promise<SessionEnd>;
}

/** Summary of a run the harness had to stop, e.g. on SIGTERM. */
export const STOPPED_SUMMARY = "Harness stopped before the run finished.";

export function runSession(pkg: ContextPackage, client: SubstationClient, log: (line: string) => void): RunSession {
  const runId = pkg.run.id;
  let finished = false;
  let ended = false;
  let asked = false;
  let unnamed = 0;
  let rounds = 0;
  return {
    runId,
    get finished() {
      return finished;
    },
    get ended() {
      return ended;
    },
    get asked() {
      return asked;
    },
    get over() {
      return finished || ended;
    },
    async call(tool, input, callId) {
      const result = await client.callTool(runId, tool, input, callId || `${tool}#${++unnamed}`);
      if (result.status === "error" && result.code === "run_ended") ended = true;
      if (result.status === "executed" && tool === "finish") finished = true;
      if (result.status === "executed" && tool === "request_approval") asked = true;
      return result;
    },
    markAsked() {
      asked = true;
    },
    async end(stop, options = {}) {
      if (finished || ended) return { ended: true };
      const text = stop.text?.trim();
      const end: RunEnd = asked
        ? { outcome: "needs_input", summary: `Waiting for an answer to the approval request.${stop.problem ? ` (Then: ${stop.problem})` : ""}` }
        : stop.problem
          ? { outcome: "failed", summary: stop.problem }
          : { outcome: "done", summary: text ? truncate(text, 200) : "Ended without calling finish." };
      try {
        const result = await endRun(client, runId, end, log, options.attempts ?? 5, `${runId}:harness-finish:${++rounds}`);
        if (result.status === "error" && result.code === "new_input") return { next: result.text };
        if (result.status === "error" && result.code === "run_ended") ended = true;
        else finished = true;
        return { ended: true };
      } catch (err) {
        log((err as Error).message);
        return { unreachable: end };
      }
    },
  };
}

/**
 * Calls finish with a fixed key, so retries are safe, and returns its result:
 * `executed`, `run_ended` (the run already ended; left as it is) or
 * `new_input`. Retries other failures with backoff (0.5 s, 1 s, 2 s, …) to ride
 * out an engine restart; throws after `attempts` tries.
 */
export async function endRun(client: SubstationClient, runId: string, end: RunEnd, log: (line: string) => void, attempts = 5, key = `${runId}:harness-finish`): Promise<ToolResult> {
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    try {
      const result = await client.callTool(runId, "finish", end, key);
      if (result.status === "executed" || (result.status === "error" && (result.code === "run_ended" || result.code === "new_input"))) return result;
      problem = result.status === "error" ? result.message : result.status;
    } catch (err) {
      problem = (err as Error).message;
    }
    if (attempt >= attempts) throw new Error(`Could not end run ${runId}: ${problem}`);
    const delay = 500 * 2 ** (attempt - 1);
    log(`could not end run ${runId} (${problem}); retrying in ${delay} ms`);
    await sleep(delay);
  }
}

const truncate = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
