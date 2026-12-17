/**
 * The test bed's harness worker (npm run e2e, and npm run dev from the repo
 * root): claims runs from the engine and runs each on a harness.
 * AGENTOS_HARNESS picks it: "pi" (default; Pi's agent loop), "claude-agent"
 * (the Claude Agent SDK), "hermes" (Hermes Agent) or "nat" (the NVIDIA NeMo
 * Agent Toolkit). The last two are Python: this process picks the model and
 * starts py_worker.py with uv. The model comes from model.ts: a real one when
 * a key is set, otherwise the mocked model. The demo's own worker is
 * examples/contract-review/worker.ts.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient, workLoop, type RunHandler } from "@agentos/client";
import { envFile, pickClaudeAgentModel, pickModel, pickOpenAIModel } from "./model.js";

if (existsSync(envFile)) process.loadEnvFile(envFile);
const log = (line: string) => console.log(`[harness] ${line}`);
const harness = process.env.AGENTOS_HARNESS ?? "pi";
if (!["pi", "claude-agent", "hermes", "nat"].includes(harness)) {
  throw new Error(`Unknown AGENTOS_HARNESS "${harness}". Set it to "pi" (default), "claude-agent", "hermes" or "nat".`);
}

/** Variables the Python worker may see: paths, locale, temp dirs, proxy and TLS settings, uv's own settings. */
const PY_PASS_THROUGH =
  /^(PATH|HOME|USER|LANG|LC_[A-Z]+|TZ|TMPDIR|TEMP|TMP|SYSTEMROOT|XDG_[A-Z_]+|AGENTOS_URL|UV_[A-Z_]+|(HTTPS?|NO|ALL)_PROXY|(https?|no|all)_proxy|SSL_CERT_(FILE|DIR)|REQUESTS_CA_BUNDLE|CURL_CA_BUNDLE)$/;

if (harness === "hermes" || harness === "nat") {
  const { model, baseUrl, apiKey, close } = await pickOpenAIModel(harness, log);
  const project = fileURLToPath(new URL("../packages/client-py", import.meta.url));
  const script = fileURLToPath(new URL("./py_worker.py", import.meta.url));
  // The Python worker gets what uv and Python need to run and reach the network, and the one key for its
  // model: never the rest of this process's environment (other keys, cloud and database credentials).
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => PY_PASS_THROUGH.test(k) && !/(TOKEN|PASSWORD|SECRET|KEY)/.test(k)));
  const child = spawn("uv", ["run", "--quiet", "--project", project, "--extra", harness, "python", script], {
    stdio: "inherit",
    env: { ...env, AGENTOS_HARNESS: harness, HARNESS_MODEL: model, HARNESS_BASE_URL: baseUrl, HARNESS_API_KEY: apiKey },
  });
  child.on("error", (err) => {
    log(`could not start the ${harness} worker: ${err.message}. Install uv (https://docs.astral.sh/uv/) and run npm run dev again.`);
    close?.();
    process.exit(1);
  });
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => child.kill(signal));
  const code = await new Promise<number>((resolve) => child.on("exit", (c) => resolve(c ?? 1)));
  close?.();
  process.exit(code);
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
// Pi and the Claude Agent SDK take new input mid-run: a follow-up comment reaches the running agent.
const client = createClient({ harness, midRun: true, ...(harness === "claude-agent" ? { ask: "AskUserQuestion" } : {}) });
log(`${harness} harness waiting for runs at ${process.env.AGENTOS_URL}`);

// SIGTERM/SIGINT: stop the agent and end the run in progress; a second signal exits at once.
const stop = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => (stop.signal.aborted ? process.exit(1) : stop.abort()));
}

await workLoop(client, handler, { signal: stop.signal, log });
close();
process.exit(0);
