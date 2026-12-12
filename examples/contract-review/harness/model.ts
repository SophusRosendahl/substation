/**
 * Picks the model: $AGENTOS_MODEL as "provider/model-id" or "mock"; otherwise
 * the first provider with an API key set; otherwise the mocked model.
 */
import { fileURLToPath } from "node:url";
import { getEnvApiKey, getModel, type Model } from "@mariozechner/pi-ai";
import { mockModel } from "./mock.js";

/** The app's .env, wherever the worker is started from. */
export const envFile = fileURLToPath(new URL("../.env", import.meta.url));

const defaults: [envKey: string, provider: string, model: string][] = [
  ["ANTHROPIC_API_KEY", "anthropic", "claude-sonnet-4-6"],
  ["OPENAI_API_KEY", "openai", "gpt-5.4-mini"],
  ["GEMINI_API_KEY", "google", "gemini-3-flash-preview"],
];

export function pickModel(log: (line: string) => void): Model<any> {
  const choice = process.env.AGENTOS_MODEL;
  if (choice === "mock") {
    log("using the mocked model (AGENTOS_MODEL=mock)");
    return mockModel();
  }
  if (choice) {
    const [provider = "", ...rest] = choice.split("/");
    const model = (getModel as any)(provider, rest.join("/"));
    if (!model) throw new Error(`Unknown model "${choice}". Set AGENTOS_MODEL to "provider/model-id" (e.g. anthropic/claude-sonnet-4-6) or "mock".`);
    // Checked only where the key variable is known: other providers (e.g. Bedrock, Vertex) may authenticate another way.
    const key = defaults.find(([, p]) => p === provider)?.[0];
    if (key && !getEnvApiKey(provider)) {
      throw new Error(`AGENTOS_MODEL=${choice} needs an API key: set ${key} in ${envFile}.`);
    }
    log(`using ${choice} (from AGENTOS_MODEL)`);
    return model;
  }
  for (const [key, provider, id] of defaults) {
    if (process.env[key]) {
      log(`using ${provider}/${id} (from ${key})`);
      return (getModel as any)(provider, id);
    }
  }
  log(`no model API key found (ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY in ${envFile}); using the mocked model`);
  return mockModel();
}
