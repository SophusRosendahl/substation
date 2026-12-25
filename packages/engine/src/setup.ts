/**
 * `substation setup`: the question an app's `npm run dev` asks once, before it starts. Who plays the agent: the scripted
 * stand-in (no key) or a real model? For a real model it asks the provider, the model, the harness and the key (typed
 * hidden), and saves them to the app's .env, which git ignores. The worker reads that file.
 *
 * It asks nothing when the choice is already made (SUBSTATION_MODEL, or a model key, in .env or the shell), and nothing
 * in a run nobody can answer (no terminal, or CI): then the app starts as it would without it.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseEnv } from "node:util";

/** The providers, their key's variable, and the model each starts with (the worker's defaults). */
const PROVIDERS = [
  { name: "Anthropic", provider: "anthropic", key: "ANTHROPIC_API_KEY", model: "claude-sonnet-4-6" },
  { name: "OpenAI", provider: "openai", key: "OPENAI_API_KEY", model: "gpt-5.4-mini" },
  { name: "Google (Gemini)", provider: "google", key: "GEMINI_API_KEY", model: "gemini-3-flash-preview" },
  { name: "Alibaba (Qwen)", provider: "alibaba", key: "DASHSCOPE_API_KEY", model: "qwen3-max" },
  { name: "Fireworks (open models)", provider: "fireworks", key: "FIREWORKS_API_KEY", model: "kimi-k3" },
];
const HARNESS_CHOICES = [
  { name: "Pi", harness: "pi" },
  { name: "Claude Agent SDK", harness: "claude-agent" },
  { name: "Hermes (needs uv)", harness: "hermes" },
  { name: "NeMo Agent Toolkit (needs uv)", harness: "nat" },
];

export interface SetupResult {
  asked: boolean;
  /** What runs the agent now, in a few words. */
  summary: string;
}

/** Sets `values` in the .env text, replacing a line for the same variable (commented out or not) and keeping the rest. */
export function withEnv(text: string, values: Record<string, string>): string {
  const lines = text ? text.replace(/\n$/, "").split("\n") : [];
  for (const [name, value] of Object.entries(values)) {
    const line = `${name}=${value}`;
    const at = lines.findIndex((l) => new RegExp(`^\\s*#?\\s*${name}=`).test(l));
    if (at >= 0) lines[at] = line;
    else lines.push(line);
  }
  return `${lines.join("\n")}\n`;
}

/** What the app's .env and the shell already choose, if anything. */
function chosen(file: string): string | undefined {
  const env = { ...(existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {}), ...process.env };
  if (env.SUBSTATION_MODEL) return env.SUBSTATION_MODEL === "mock" ? "the scripted agent (SUBSTATION_MODEL=mock)" : env.SUBSTATION_MODEL;
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  const keyed = PROVIDERS.find((p) => fromFile[p.key]);
  return keyed && `${keyed.provider}/${keyed.model} (the key in .env)`;
}

/** Reads a line without showing it: for the key. */
function hidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    process.stdout.write(question);
    input.setRawMode(true);
    input.resume();
    let typed = "";
    const done = (fn: () => void) => (input.setRawMode(false), input.pause(), input.off("data", onData), process.stdout.write("\n"), fn());
    const onData = (chunk: Buffer) => {
      for (const ch of chunk.toString("utf8")) {
        if (ch === "\r" || ch === "\n") return done(() => resolve(typed.trim()));
        if (ch === "\u0003") return done(() => reject(new Error("cancelled")));
        if (ch === "\u007f" || ch === "\b") {
          if (typed) (typed = typed.slice(0, -1)), process.stdout.write("\b \b");
        } else if (ch >= " ") (typed += ch), process.stdout.write("•");
      }
    };
    input.on("data", onData);
  });
}

/** Asks for one of `options` by number; Enter takes the first. */
async function pick<T extends { name: string }>(rl: ReturnType<typeof createInterface>, question: string, options: T[]): Promise<T> {
  console.log(`\n  ${question}`);
  options.forEach((o, i) => console.log(`    ${i + 1}) ${o.name}${i === 0 ? "  (Enter)" : ""}`));
  for (;;) {
    const answer = (await rl.question("  > ")).trim();
    if (!answer) return options[0]!;
    const n = Number(answer);
    if (Number.isInteger(n) && options[n - 1]) return options[n - 1]!;
    console.log(`  Type a number from 1 to ${options.length}.`);
  }
}

export async function setup(dir = "."): Promise<SetupResult> {
  const file = path.resolve(dir, ".env");
  const already = chosen(file);
  if (already) return { asked: false, summary: `The agent runs on ${already}. To choose again, remove SUBSTATION_MODEL and the key from ${file}.` };
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.CI) {
    return { asked: false, summary: "No terminal to ask in: the scripted agent plays the agent. Set a key in .env for a real model." };
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const mode = await pick(rl, "Who plays the agent?", [
      { name: "The scripted agent: no key needed, knows the demo's prompts", real: false },
      { name: "A real model: you need an API key", real: true },
    ]);
    const before = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (!mode.real) {
      writeFileSync(file, withEnv(before, { SUBSTATION_MODEL: "mock" }));
      return { asked: true, summary: `The scripted agent it is. Saved in ${file}; remove SUBSTATION_MODEL there to choose again.` };
    }
    const provider = await pick(rl, "Which provider?", PROVIDERS);
    const typed = (await rl.question(`\n  Model (Enter for ${provider.model}): `)).trim();
    const model = typed.replace(new RegExp(`^${provider.provider}/`), "") || provider.model;
    // The Claude Agent SDK speaks Anthropic's API: Anthropic, or a provider with an Anthropic-compatible endpoint.
    const harnesses = HARNESS_CHOICES.filter((h) => h.harness !== "claude-agent" || ["anthropic", "alibaba", "fireworks"].includes(provider.provider));
    const harness = await pick(rl, "Which harness runs the agent?", harnesses);
    rl.close();
    let key = "";
    while (!key) key = await hidden(`\n  ${provider.key} (hidden, saved only in .env): `);
    writeFileSync(file, withEnv(before, { [provider.key]: key, SUBSTATION_MODEL: `${provider.provider}/${model}`, SUBSTATION_HARNESS: harness.harness }), { mode: 0o600 });
    return { asked: true, summary: `Saved in ${file} (git ignores it): ${provider.provider}/${model} on ${harness.name}. Remove SUBSTATION_MODEL and the key there to choose again.` };
  } finally {
    rl.close();
  }
}
