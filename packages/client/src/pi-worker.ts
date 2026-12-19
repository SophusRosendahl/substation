/**
 * A ready harness worker: claims runs from the engine at AGENTOS_URL and runs
 * each on Pi's agent loop with a real model. The Vite plugin starts it with
 * `agentos({ worker: "@agentos/client/pi-worker" })`; in production run
 * `agentos-pi-worker` with AGENTOS_URL set.
 *
 * The model is AGENTOS_MODEL ("provider/model-id", default
 * anthropic/claude-sonnet-4-6) with that provider's key (e.g.
 * ANTHROPIC_API_KEY), from the environment or a `.env` in the working
 * directory. Needs @mariozechner/pi-ai and @mariozechner/pi-agent-core.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { getEnvApiKey, getModel } from "@mariozechner/pi-ai";
import { createClient, workLoop } from "./index.js";
import { runWithPi } from "./pi.js";

const envFile = path.resolve(".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
const choice = process.env.AGENTOS_MODEL ?? "anthropic/claude-sonnet-4-6";
const [provider = "", ...rest] = choice.split("/");
const model = (getModel as (provider: string, id: string) => unknown)(provider, rest.join("/"));
if (!model) throw new Error(`Unknown model "${choice}". Set AGENTOS_MODEL to "provider/model-id", e.g. anthropic/claude-sonnet-4-6.`);
if (!getEnvApiKey(provider)) {
  throw new Error(`No API key for ${provider}: set it in ${envFile} (e.g. ANTHROPIC_API_KEY), or set AGENTOS_WORKER=off to start no worker.`);
}

const client = createClient({ harness: "pi", midRun: true });
const stop = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => stop.abort());
await workLoop(client, (pkg, { signal, log }) => runWithPi(pkg, client, { model: model as never, signal, log }), { signal: stop.signal });
process.exit(0);
