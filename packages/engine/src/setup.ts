/**
 * `substation setup`: the question an app's `npm run dev` asks once, before it starts. Who plays the agent: the scripted
 * stand-in (no key) or a real model? For a real model it asks the provider, the harness and the key (typed hidden;
 * each provider has its model), and saves them to the app's .env, which git ignores. The worker reads that file.
 * A key saved in an app next to this one is offered first, so it is typed once.
 *
 * A real model is tried with one tiny request each time, so a wrong key or model shows here and the app does not open.
 *
 * It asks nothing when the choice is already made (SUBSTATION_MODEL, or a model key, in .env or the shell), and nothing
 * in a run nobody can answer (no terminal, or CI): then the app starts as it would without it.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

/** The providers, their key's variable, and the model each runs (the worker's defaults). */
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
  /** What runs the agent now, in a few words; or why it cannot run, and the fix. */
  summary: string;
  /** The model did not answer: do not start the app. */
  failed?: true;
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

/** Tries the model in SUBSTATION_MODEL with its key from the environment: what went wrong, if anything. */
async function tryModel(): Promise<string | undefined> {
  // Resolved at run time: the client is built after this package.
  const worker = (await import(pathToFileURL(createRequire(import.meta.url).resolve("@substation-ai/client/try-model")).href)) as { tryModel(): Promise<string | undefined> };
  return worker.tryModel();
}

/** What the app's .env and the shell already choose, if anything: the model, and where that was said. */
function chosen(file: string): { model: string; from: string } | undefined {
  const env = { ...(existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {}), ...process.env };
  if (env.SUBSTATION_MODEL) return { model: env.SUBSTATION_MODEL, from: "SUBSTATION_MODEL" };
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  const keyed = PROVIDERS.find((p) => fromFile[p.key]);
  return keyed && { model: `${keyed.provider}/${keyed.model}`, from: "the key in .env" };
}

/**
 * Keys that setup saved in the apps next to this one (`../<app>/.env`), by provider. Only apps
 * whose package.json uses @substation-ai/engine count, so other projects' .env files are left alone.
 */
export function savedKeys(dir: string) {
  const here = path.resolve(dir);
  const parent = path.dirname(here);
  const found: { provider: (typeof PROVIDERS)[number]; keys: string[]; apps: string[] }[] = [];
  for (const app of readdirSync(parent).sort()) {
    const file = path.join(parent, app, ".env");
    const manifest = path.join(parent, app, "package.json");
    if (path.join(parent, app) === here || !existsSync(file) || !existsSync(manifest)) continue;
    if (!readFileSync(manifest, "utf8").includes('"@substation-ai/engine"')) continue;
    const env = parseEnv(readFileSync(file, "utf8"));
    for (const provider of PROVIDERS) {
      const key = env[provider.key];
      if (!key) continue;
      const known = found.find((f) => f.provider === provider);
      if (!known) found.push({ provider, keys: [key], apps: [app] });
      else if (!known.keys.includes(key)) known.keys.push(key), known.apps.push(app);
    }
  }
  return found;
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

export async function setup(dir = ".", tryIt = tryModel): Promise<SetupResult> {
  const file = path.resolve(dir, ".env");
  const already = chosen(file);
  if (already) {
    const again = `To choose again, remove SUBSTATION_MODEL and the key from ${file}, then start the app.`;
    if (already.model === "mock") return { asked: false, summary: `The scripted agent plays the agent. ${again}` };
    if (existsSync(file)) process.loadEnvFile(file);
    process.env.SUBSTATION_MODEL = already.model;
    console.log(`\n  Trying ${already.model}…`);
    const problem = await tryIt();
    if (problem) return { asked: false, failed: true, summary: `${already.model} (${already.from}) did not answer, so the app was not started: ${problem}\n  ${again}` };
    return { asked: false, summary: `The agent runs on ${already.model}. ${again}` };
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.CI) {
    return { asked: false, summary: "No terminal to ask in: the scripted agent plays the agent. Set a key in .env for a real model." };
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const mode = await pick<{ name: string; real: boolean; saved?: ReturnType<typeof savedKeys>[number] }>(rl, "Who plays the agent?", [
      ...savedKeys(dir).map((saved) => ({ name: `${saved.provider.name}: ${saved.provider.model}, with the key you saved in ${saved.apps.join(" or ")}`, real: true, saved })),
      { name: "The scripted agent: no key needed, knows the demo's prompts", real: false },
      { name: "A real model: you need an API key", real: true },
    ]);
    const before = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (!mode.real) {
      writeFileSync(file, withEnv(before, { SUBSTATION_MODEL: "mock" }));
      return { asked: true, summary: `The scripted agent it is. Saved in ${file}; remove SUBSTATION_MODEL there to choose again.` };
    }
    const provider = mode.saved?.provider ?? await pick(rl, "Which provider? Each comes with its model.", PROVIDERS.map((p) => ({ ...p, name: `${p.name}: ${p.model}` })));
    const model = `${provider.provider}/${provider.model}`;
    // The Claude Agent SDK speaks Anthropic's API: Anthropic, or a provider with an Anthropic-compatible endpoint.
    const harnesses = HARNESS_CHOICES.filter((h) => h.harness !== "claude-agent" || ["anthropic", "alibaba", "fireworks"].includes(provider.provider));
    const harness = await pick(rl, "Which harness runs the agent?", harnesses);
    rl.close();
    const saved = [...(mode.saved?.keys ?? [])];
    process.env.SUBSTATION_MODEL = model;
    const values: Record<string, string> = {};
    for (;;) {
      let key = saved.shift() ?? "";
      const typed = !key;
      while (!key) key = await hidden(`\n  ${provider.key} (hidden, saved only in .env): `);
      process.env[provider.key] = key;
      console.log(`\n  Trying ${model}…`);
      const problem = await tryIt();
      if (!problem) {
        values[provider.key] = key;
        break;
      }
      console.log(`  It did not answer: ${problem}`);
      if (!saved.length) console.log(`  ${typed ? "Check the key and enter it again" : "Enter another key"}, or press Ctrl+C to stop.`);
    }
    writeFileSync(file, withEnv(before, { ...values, SUBSTATION_MODEL: model, SUBSTATION_HARNESS: harness.harness }), { mode: 0o600 });
    return { asked: true, summary: `Saved in ${file} (git ignores it): ${model} on ${harness.name}. Remove SUBSTATION_MODEL and the key there to choose again.` };
  } finally {
    rl.close();
  }
}
