/**
 * Picks the model: $AGENTOS_MODEL as "provider/model-id" or "mock"; otherwise
 * the first provider with an API key set; otherwise the mocked model.
 */
import { fileURLToPath } from "node:url";
import { getEnvApiKey, getModel, type Model } from "@mariozechner/pi-ai";
import { mockModel } from "./mock.js";

/** The app's .env, wherever the worker is started from. */
export const envFile = fileURLToPath(new URL("../.env", import.meta.url));

/** A model, and its API key when Pi does not read it from the environment itself. */
export interface ModelChoice {
  model: Model<any>;
  getApiKey?: (provider: string) => string | undefined;
}

/** Providers Pi knows: it reads their key from the environment. */
const builtIn: [envKey: string, provider: string, model: string][] = [
  ["ANTHROPIC_API_KEY", "anthropic", "claude-sonnet-4-6"],
  ["OPENAI_API_KEY", "openai", "gpt-5.4-mini"],
  ["GEMINI_API_KEY", "google", "gemini-3-flash-preview"],
];

/**
 * Alibaba Cloud Model Studio (Qwen), through its OpenAI-compatible endpoint.
 * Pi has no entry for it, so the model is described here. DASHSCOPE_BASE_URL
 * picks the region (default: international, Singapore).
 */
const ALIBABA_KEY = "DASHSCOPE_API_KEY";
const ALIBABA_DEFAULT = "qwen3-max";
function alibabaModel(id: string): ModelChoice {
  const model: Model<"openai-completions"> = {
    id,
    name: `Qwen ${id}`,
    api: "openai-completions",
    provider: "alibaba",
    baseUrl: process.env.DASHSCOPE_BASE_URL ?? "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 131072,
    maxTokens: 8192,
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
      supportsStrictMode: false,
      thinkingFormat: "qwen",
    },
  };
  return { model, getApiKey: (provider) => (provider === "alibaba" ? process.env[ALIBABA_KEY] : undefined) };
}

const EXAMPLE = "anthropic/claude-sonnet-4-6 or alibaba/qwen3-max";

export function pickModel(log: (line: string) => void): ModelChoice {
  const choice = process.env.AGENTOS_MODEL;
  if (choice === "mock") {
    log("using the mocked model (AGENTOS_MODEL=mock)");
    return { model: mockModel() };
  }
  if (choice) {
    const [provider = "", ...rest] = choice.split("/");
    const id = rest.join("/");
    if (provider === "alibaba") {
      if (!process.env[ALIBABA_KEY]) throw new Error(`AGENTOS_MODEL=${choice} needs an API key: set ${ALIBABA_KEY} in ${envFile}.`);
      log(`using ${choice} (from AGENTOS_MODEL)`);
      return alibabaModel(id || ALIBABA_DEFAULT);
    }
    const model = (getModel as any)(provider, id);
    if (!model) throw new Error(`Unknown model "${choice}". Set AGENTOS_MODEL to "provider/model-id" (e.g. ${EXAMPLE}) or "mock".`);
    // Checked only where the key variable is known: other providers (e.g. Bedrock, Vertex) may authenticate another way.
    const key = builtIn.find(([, p]) => p === provider)?.[0];
    if (key && !getEnvApiKey(provider)) {
      throw new Error(`AGENTOS_MODEL=${choice} needs an API key: set ${key} in ${envFile}.`);
    }
    log(`using ${choice} (from AGENTOS_MODEL)`);
    return { model };
  }
  for (const [key, provider, id] of builtIn) {
    if (process.env[key]) {
      log(`using ${provider}/${id} (from ${key})`);
      return { model: (getModel as any)(provider, id) };
    }
  }
  if (process.env[ALIBABA_KEY]) {
    log(`using alibaba/${ALIBABA_DEFAULT} (from ${ALIBABA_KEY})`);
    return alibabaModel(ALIBABA_DEFAULT);
  }
  log(`no model API key found (ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY or ${ALIBABA_KEY} in ${envFile}); using the mocked model`);
  return { model: mockModel() };
}
