/**
 * Picks the model: $SUBSTATION_MODEL as "provider/model-id" or "mock"; otherwise
 * the first provider with an API key in the app's .env; otherwise the mocked
 * model. A key that is only in the shell's environment is used when
 * SUBSTATION_MODEL names its provider, never by default: starting a demo does
 * not spend on a key that happens to be exported.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { getEnvApiKey, getModel, getModels, type Model } from "@earendil-works/pi-ai";
import { mockModel } from "./mock.js";

/** The app's .env: the worker runs in the app's folder. */
export const envFile = path.resolve(".env");

/** The variables the app's .env sets: only a key from there picks a real model by default. */
const inEnvFile = new Set(existsSync(envFile) ? Object.entries(parseEnv(readFileSync(envFile, "utf8"))).filter(([, v]) => v).map(([k]) => k) : []);
const KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "DASHSCOPE_API_KEY", "FIREWORKS_API_KEY"];
/** Whether the app's .env sets this key (and it is in the environment, as the worker loads the file). */
const chosen = (key: string) => inEnvFile.has(key) && Boolean(process.env[key]);
/** Why the mocked model plays the agent, with the keys that were left alone. */
function whyMock(): string {
  const ignored = KEYS.filter((k) => process.env[k] && !inEnvFile.has(k));
  return ignored.length
    ? `no model API key in ${envFile} (${ignored.join(", ")} is set in your shell, and not used unless you ask: put it in that file, or set SUBSTATION_MODEL to "provider/model-id")`
    : `no model API key in ${envFile} (${KEYS.join(", ")})`;
}

/** A model, and its API key when Pi does not read it from the environment itself. */
export interface ModelChoice {
  model: Model<any>;
  getApiKey?: (provider: string) => string | undefined;
}

/** The same on Pi and the Claude Agent SDK, so switching the harness does not switch the model. */
const CLAUDE_DEFAULT = "claude-sonnet-4-6";

/** Providers Pi knows: it reads their key from the environment. */
const builtIn: [envKey: string, provider: string, model: string][] = [
  ["ANTHROPIC_API_KEY", "anthropic", CLAUDE_DEFAULT],
  ["OPENAI_API_KEY", "openai", "gpt-5.4-mini"],
  ["GEMINI_API_KEY", "google", "gemini-3-flash-preview"],
];

/**
 * Fireworks AI: open models behind one key. Pi knows it (through Fireworks' Anthropic-compatible
 * endpoint); the Claude Agent SDK uses the same endpoint, the Python harnesses the OpenAI-compatible one.
 * A model is "fireworks/kimi-k3" for short, or its full id, "fireworks/accounts/fireworks/models/kimi-k3".
 */
const FIREWORKS_KEY = "FIREWORKS_API_KEY";
const FIREWORKS_DEFAULT = "kimi-k3";
const FIREWORKS_ANTHROPIC_URL = "https://api.fireworks.ai/inference";
const FIREWORKS_OPENAI_URL = "https://api.fireworks.ai/inference/v1";
/** Fireworks' full model id: a short name is one of its own models. */
const fireworksId = (id: string) => (!id ? `accounts/fireworks/models/${FIREWORKS_DEFAULT}` : id.includes("/") ? id : `accounts/fireworks/models/${id}`);
/** The Pi model for a Fireworks id; one Pi does not list yet is described like the ones it does. */
function fireworksModel(id: string): Model<any> {
  const known = (getModel as any)("fireworks", id) as Model<any> | undefined;
  if (known) return known;
  const like = (getModels as any)("fireworks")[0] as Model<any>;
  return { ...like, id, name: id, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
}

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
  const choice = process.env.SUBSTATION_MODEL;
  if (choice === "mock") {
    log("using the mocked model (SUBSTATION_MODEL=mock)");
    return { model: mockModel() };
  }
  if (choice) {
    const [provider = "", ...rest] = choice.split("/");
    const id = rest.join("/");
    if (provider === "alibaba") {
      if (!process.env[ALIBABA_KEY]) throw new Error(`SUBSTATION_MODEL=${choice} needs an API key: set ${ALIBABA_KEY} in ${envFile}.`);
      log(`using ${choice} (from SUBSTATION_MODEL)`);
      return alibabaModel(id || ALIBABA_DEFAULT);
    }
    if (provider === "fireworks") {
      if (!process.env[FIREWORKS_KEY]) throw new Error(`SUBSTATION_MODEL=${choice} needs an API key: set ${FIREWORKS_KEY} in ${envFile}.`);
      log(`using fireworks/${fireworksId(id)} (from SUBSTATION_MODEL)`);
      return { model: fireworksModel(fireworksId(id)) };
    }
    const model = (getModel as any)(provider, id);
    if (!model) throw new Error(`Unknown model "${choice}". Set SUBSTATION_MODEL to "provider/model-id" (e.g. ${EXAMPLE}) or "mock".`);
    // Checked only where the key variable is known: other providers (e.g. Bedrock, Vertex) may authenticate another way.
    const key = builtIn.find(([, p]) => p === provider)?.[0];
    if (key && !getEnvApiKey(provider)) {
      throw new Error(`SUBSTATION_MODEL=${choice} needs an API key: set ${key} in ${envFile}.`);
    }
    log(`using ${choice} (from SUBSTATION_MODEL)`);
    return { model };
  }
  for (const [key, provider, id] of builtIn) {
    if (chosen(key)) {
      log(`using ${provider}/${id} (from ${key})`);
      return { model: (getModel as any)(provider, id) };
    }
  }
  if (chosen(ALIBABA_KEY)) {
    log(`using alibaba/${ALIBABA_DEFAULT} (from ${ALIBABA_KEY})`);
    return alibabaModel(ALIBABA_DEFAULT);
  }
  if (chosen(FIREWORKS_KEY)) {
    log(`using fireworks/${fireworksId("")} (from ${FIREWORKS_KEY})`);
    return { model: fireworksModel(fireworksId("")) };
  }
  log(`using the mocked model: ${whyMock()}`);
  return { model: mockModel() };
}

/** A model for the Claude Agent SDK: its id and the environment that points Claude Code at it. */
export interface ClaudeAgentChoice {
  model: string;
  env: Record<string, string>;
  /** Stops the mocked model's server, if one was started. */
  close?: () => void;
}

/** Alibaba Cloud's Anthropic-compatible endpoint (Singapore). DASHSCOPE_ANTHROPIC_BASE_URL overrides it. */
const ALIBABA_ANTHROPIC_URL = "https://dashscope-intl.aliyuncs.com/apps/anthropic";

/**
 * The model for SUBSTATION_HARNESS=claude-agent. It speaks the Anthropic Messages
 * API, so: "anthropic/<id>", "alibaba/<id>" (Qwen) and "fireworks/<id>" (both behind
 * Anthropic-compatible endpoints), or "mock" (the scripted scenarios served
 * over HTTP by mock-server.ts). Default, from the app's .env: ANTHROPIC_API_KEY, then
 * DASHSCOPE_API_KEY, then FIREWORKS_API_KEY, then the mock.
 */
export async function pickClaudeAgentModel(log: (line: string) => void): Promise<ClaudeAgentChoice> {
  const choice = process.env.SUBSTATION_MODEL ?? (chosen("ANTHROPIC_API_KEY") ? `anthropic/${CLAUDE_DEFAULT}` : chosen(ALIBABA_KEY) ? `alibaba/${ALIBABA_DEFAULT}` : chosen(FIREWORKS_KEY) ? "fireworks/" : "mock");
  if (choice === "mock") {
    const { startMockServer } = await import("./mock-server.js");
    const { url, server } = await startMockServer();
    log(`using the mocked model, served at ${url}: ${process.env.SUBSTATION_MODEL ? "SUBSTATION_MODEL=mock" : whyMock()}`);
    return { model: CLAUDE_DEFAULT, env: { ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: "mock" }, close: () => server.close() };
  }
  const [provider = "", ...rest] = choice.split("/");
  const id = rest.join("/");
  if (provider === "anthropic") {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) throw new Error(`SUBSTATION_MODEL=${choice} needs an API key: set ANTHROPIC_API_KEY in ${envFile}.`);
    log(`using ${provider}/${id || CLAUDE_DEFAULT} on the Claude Agent SDK`);
    return { model: id || CLAUDE_DEFAULT, env: { ANTHROPIC_API_KEY: key } };
  }
  if (provider === "alibaba") {
    const key = process.env[ALIBABA_KEY];
    if (!key) throw new Error(`SUBSTATION_MODEL=${choice} needs an API key: set ${ALIBABA_KEY} in ${envFile}.`);
    log(`using ${provider}/${id || ALIBABA_DEFAULT} on the Claude Agent SDK`);
    return {
      model: id || ALIBABA_DEFAULT,
      env: { ANTHROPIC_BASE_URL: process.env.DASHSCOPE_ANTHROPIC_BASE_URL ?? ALIBABA_ANTHROPIC_URL, ANTHROPIC_AUTH_TOKEN: key },
    };
  }
  if (provider === "fireworks") {
    const key = process.env[FIREWORKS_KEY];
    if (!key) throw new Error(`SUBSTATION_MODEL=${choice} needs an API key: set ${FIREWORKS_KEY} in ${envFile}.`);
    log(`using fireworks/${fireworksId(id)} on the Claude Agent SDK`);
    return { model: fireworksId(id), env: { ANTHROPIC_BASE_URL: FIREWORKS_ANTHROPIC_URL, ANTHROPIC_AUTH_TOKEN: key } };
  }
  throw new Error(`SUBSTATION_HARNESS=claude-agent needs a model that speaks the Anthropic Messages API. Set SUBSTATION_MODEL to "anthropic/<id>", "alibaba/<id>", "fireworks/<id>" or "mock", not "${choice}".`);
}

/** A model for the Python harnesses (SUBSTATION_HARNESS=hermes or nat): an OpenAI-compatible endpoint, passed to the Python worker. */
export interface OpenAIChoice {
  model: string;
  baseUrl: string;
  apiKey: string;
  /** Stops the mocked model's server, if one was started. */
  close?: () => void;
}

/**
 * The model for the Python harnesses (Hermes, the NeMo Agent Toolkit). Both
 * speak the OpenAI Chat Completions API, so: "alibaba/<id>" (Qwen, DASHSCOPE_BASE_URL picks the
 * region), "openai/<id>", "fireworks/<id>", or "mock" (the scripted scenarios served over HTTP
 * by mock-server.ts). Default, from the app's .env: DASHSCOPE_API_KEY, then OPENAI_API_KEY, then FIREWORKS_API_KEY, then the mock.
 */
export async function pickOpenAIModel(harness: string, log: (line: string) => void): Promise<OpenAIChoice> {
  const choice = process.env.SUBSTATION_MODEL ?? (chosen(ALIBABA_KEY) ? `alibaba/${ALIBABA_DEFAULT}` : chosen("OPENAI_API_KEY") ? "openai/gpt-5.4-mini" : chosen(FIREWORKS_KEY) ? "fireworks/" : "mock");
  if (choice === "mock") {
    const { startMockServer } = await import("./mock-server.js");
    const { url, server } = await startMockServer();
    log(`using the mocked model, served at ${url}: ${process.env.SUBSTATION_MODEL ? "SUBSTATION_MODEL=mock" : whyMock()}`);
    return { model: "mock-scripted", baseUrl: `${url}/v1`, apiKey: "mock", close: () => server.close() };
  }
  const [provider = "", ...rest] = choice.split("/");
  const id = rest.join("/");
  if (provider === "alibaba") {
    const key = process.env[ALIBABA_KEY];
    if (!key) throw new Error(`SUBSTATION_MODEL=${choice} needs an API key: set ${ALIBABA_KEY} in ${envFile}.`);
    log(`using ${provider}/${id || ALIBABA_DEFAULT} on ${harness}`);
    return { model: id || ALIBABA_DEFAULT, baseUrl: process.env.DASHSCOPE_BASE_URL ?? "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", apiKey: key };
  }
  if (provider === "openai") {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error(`SUBSTATION_MODEL=${choice} needs an API key: set OPENAI_API_KEY in ${envFile}.`);
    log(`using ${provider}/${id} on ${harness}`);
    return { model: id || "gpt-5.4-mini", baseUrl: "https://api.openai.com/v1", apiKey: key };
  }
  if (provider === "fireworks") {
    const key = process.env[FIREWORKS_KEY];
    if (!key) throw new Error(`SUBSTATION_MODEL=${choice} needs an API key: set ${FIREWORKS_KEY} in ${envFile}.`);
    log(`using fireworks/${fireworksId(id)} on ${harness}`);
    return { model: fireworksId(id), baseUrl: FIREWORKS_OPENAI_URL, apiKey: key };
  }
  throw new Error(`SUBSTATION_HARNESS=${harness} needs a model with an OpenAI-compatible API. Set SUBSTATION_MODEL to "alibaba/<id>", "openai/<id>", "fireworks/<id>" or "mock", not "${choice}".`);
}
