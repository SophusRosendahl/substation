/**
 * Harness worker: claims runs from the engine and runs each on a harness.
 * AGENTOS_HARNESS picks it: "pi" (default; Pi's agent loop) or "claude-agent"
 * (the Claude Agent SDK). The model comes from model.ts.
 */
import { existsSync } from "node:fs";
import { createClient, workLoop, type RunHandler } from "@agentos/client";
import { envFile, pickClaudeAgentModel, pickModel } from "./model.js";

if (existsSync(envFile)) process.loadEnvFile(envFile);
const log = (line: string) => console.log(`[harness] ${line}`);
const harness = process.env.AGENTOS_HARNESS ?? "pi";
if (harness !== "pi" && harness !== "claude-agent") {
  throw new Error(`Unknown AGENTOS_HARNESS "${harness}". Set it to "pi" (default) or "claude-agent".`);
}

let handler: RunHandler;
let close = () => {};
if (harness === "claude-agent") {
  const { runWithClaudeAgent } = await import("@agentos/client/claude-agent");
  const { model, env, close: stopMock } = await pickClaudeAgentModel(log);
  if (stopMock) close = stopMock;
  handler = (pkg, { signal }) =>
    runWithClaudeAgent(pkg, client, {
      model,
      env,
      signal,
      log,
      onMessage: (m) => {
        if (m.type === "assistant") for (const b of m.message.content) if (b.type === "tool_use") log(`→ ${b.name}`);
      },
    });
} else {
  const { runWithPi } = await import("@agentos/client/pi");
  const { model, getApiKey } = pickModel(log);
  handler = (pkg, { signal }) =>
    runWithPi(pkg, client, {
      model,
      ...(getApiKey ? { getApiKey } : {}),
      signal,
      log,
      onEvent: (e) => {
        if (e.type === "tool_execution_start") log(`→ ${e.toolName}`);
      },
    });
}
// A harness with its own "ask the user" tool names it, so the engine leaves request_approval out.
const client = createClient({ harness, ...(harness === "claude-agent" ? { ask: "AskUserQuestion" } : {}) });
log(`${harness} harness waiting for runs at ${process.env.AGENTOS_URL}`);

// SIGTERM/SIGINT: stop the agent and end the run in progress; a second signal exits at once.
const stop = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => (stop.signal.aborted ? process.exit(1) : stop.abort()));
}

await workLoop(client, handler, { signal: stop.signal, log });
close();
process.exit(0);
