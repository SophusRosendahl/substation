/** Ending a run from the harness side. Internal: not in the package's exports; handlers return a RunEnd instead. */
import { setTimeout as sleep } from "node:timers/promises";
import type { AgentosClient, RunEnd } from "./index.js";

/** Summary of a run the harness had to stop, e.g. on SIGTERM. */
export const STOPPED_SUMMARY = "Harness stopped before the run finished.";

/**
 * Calls finish with a fixed key, so retries are safe. A run that already ended
 * is left as it is. Retries with backoff (0.5 s, 1 s, 2 s, …) to ride out an
 * engine restart; throws after `attempts` tries.
 */
export async function endRun(client: AgentosClient, runId: string, end: RunEnd, log: (line: string) => void, attempts = 5): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    try {
      const result = await client.callTool(runId, "finish", end, `${runId}:harness-finish`);
      if (result.status === "executed" || (result.status === "error" && result.code === "run_ended")) return;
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
