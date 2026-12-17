/**
 * The demo's harness worker: claims runs from the engine and runs each on Pi's
 * agent loop. `npm run dev` starts it. Set ANTHROPIC_API_KEY in .env, or
 * AGENTOS_MODEL to another "provider/model-id" with its key.
 *
 * The mocked model (no key needed) and the other harnesses live in the repo's
 * e2e/ folder: `npm run dev` from the repo root uses them.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient, workLoop } from "@agentos/client";
import { runWithPi } from "@agentos/client/pi";
import { getEnvApiKey, getModel } from "@mariozechner/pi-ai";

const envFile = fileURLToPath(new URL(".env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const choice = process.env.AGENTOS_MODEL ?? "anthropic/claude-sonnet-4-6";
const [provider = "", ...rest] = choice.split("/");
const model = (getModel as any)(provider, rest.join("/"));
if (!model) throw new Error(`Unknown model "${choice}". Set AGENTOS_MODEL to "provider/model-id", e.g. anthropic/claude-sonnet-4-6.`);
if (!getEnvApiKey(provider)) {
  throw new Error(`No API key for ${provider}: set it in ${envFile} (e.g. ANTHROPIC_API_KEY). To try the demo without a key, run npm run dev from the repo root.`);
}

const client = createClient({ harness: "pi", midRun: true });
const stop = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => stop.abort());
await workLoop(client, (pkg, { signal, log }) => runWithPi(pkg, client, { model, signal, log }), { signal: stop.signal });
process.exit(0);
