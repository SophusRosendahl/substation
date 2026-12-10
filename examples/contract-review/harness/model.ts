/**
 * Picks the model: $AGENTOS_MODEL as "provider/model-id" or "mock"; otherwise
 * the first provider with an API key set; otherwise the mocked model.
 */
import { getModel, type Model } from "@mariozechner/pi-ai";
import { mockModel } from "./mock.js";

const defaults: [envKey: string, provider: string, model: string][] = [
  ["ANTHROPIC_API_KEY", "anthropic", "claude-sonnet-4-5"],
  ["OPENAI_API_KEY", "openai", "gpt-5-mini"],
  ["GEMINI_API_KEY", "google", "gemini-2.5-flash"],
];

export function pickModel(log: (line: string) => void): Model<any> {
  const choice = process.env.AGENTOS_MODEL;
  if (choice === "mock") return mockModel();
  if (choice) {
    const [provider, ...rest] = choice.split("/");
    const model = (getModel as any)(provider, rest.join("/"));
    if (!model) throw new Error(`Unknown model "${choice}". Set AGENTOS_MODEL to "provider/model-id" (e.g. anthropic/claude-sonnet-4-5) or "mock".`);
    return model;
  }
  for (const [key, provider, id] of defaults) {
    if (process.env[key]) {
      log(`using ${provider}/${id} (from ${key})`);
      return (getModel as any)(provider, id);
    }
  }
  log("no model API key found (ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY in .env); using the mocked model");
  return mockModel();
}
