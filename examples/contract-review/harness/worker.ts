/** Harness worker: claims runs from the engine and runs them on Pi's agent loop. */
import { existsSync } from "node:fs";
import { createClient, workLoop } from "@agentos/client";
import { runWithPi } from "@agentos/client/pi";
import { envFile, pickModel } from "./model.js";

if (existsSync(envFile)) process.loadEnvFile(envFile);
const log = (line: string) => console.log(`[harness] ${line}`);
const { model, getApiKey } = pickModel(log);
const client = createClient({ harness: "pi" });
log(`waiting for runs at ${process.env.AGENTOS_URL}`);

// SIGTERM/SIGINT: stop the agent and end the run in progress; a second signal exits at once.
const stop = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => (stop.signal.aborted ? process.exit(1) : stop.abort()));
}

await workLoop(
  client,
  (pkg, { signal }) =>
    runWithPi(pkg, client, {
      model,
      getApiKey,
      signal,
      log,
      onEvent: (e) => {
        if (e.type === "tool_execution_start") log(`→ ${e.toolName}`);
      },
    }),
  { signal: stop.signal, log },
);
process.exit(0);
