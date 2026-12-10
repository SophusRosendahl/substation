/** Harness worker: claims runs from the engine and runs them on Pi's agent loop. */
import { existsSync } from "node:fs";
import { createClient } from "@agentos/client";
import { workLoop } from "@agentos/client/pi";
import { pickModel } from "./model.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const log = (line: string) => console.log(`[harness] ${line}`);
const model = pickModel(log);
log(`waiting for runs at ${process.env.AGENTOS_URL}`);

await workLoop(createClient({ harness: "pi" }), {
  model,
  log,
  onEvent: (e) => {
    if (e.type === "tool_execution_start") log(`→ ${e.toolName}`);
  },
});
