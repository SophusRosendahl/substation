/**
 * What every notebook here needs before its first real cell: Node for the
 * agent's worker, the repo's packages built, uv for the Python harnesses, and
 * your model's API key, if there is one. Runs in Deno's Jupyter kernel.
 */
import { load } from "jsr:@std/dotenv@0.225";

const repo = new URL("../", import.meta.url).pathname;

/** Runs a command and returns what it printed; throws with its output if it fails. */
export async function sh(cmd: string, ...args: string[]): Promise<string> {
  const out = await new Deno.Command(cmd, { args, stdout: "piped", stderr: "piped" }).output();
  const text = new TextDecoder().decode(out.stdout) + new TextDecoder().decode(out.stderr);
  if (!out.success) throw new Error(`${cmd} ${args.join(" ")} failed:\n${text}`);
  return text.trim();
}

/** Installs and builds what is missing. The first run takes a minute or two. */
export async function setup(): Promise<void> {
  await node();
  const installed = await Deno.stat(`${repo}node_modules/vite`).then(() => true, () => false);
  if (!installed) {
    console.log("Installing the packages (a minute or two)…");
    await sh("npm", "ci", "--prefix", repo);
  }
  await sh("npm", "run", "build", "--prefix", repo);
  console.log("Ready: Node", await sh("node", "--version"), "and the Substation packages.");
}

/** The agent's worker runs on Node 22.13+. Where it is missing, this downloads one into .tools/ at the repo root. */
async function node(): Promise<void> {
  const [major = 0, minor = 0] = (await sh("node", "--version").catch(() => "v0.0")).replace("v", "").split(".").map(Number);
  if (major > 22 || (major === 22 && minor >= 13)) return;
  const platform = Deno.build.os;
  if (platform !== "linux" && platform !== "darwin") throw new Error("Install Node.js 22.13+ from https://nodejs.org, then run this cell again.");
  const releases: { version: string }[] = await (await fetch("https://nodejs.org/dist/index.json")).json();
  const version = releases.find((r) => r.version.startsWith("v22."))!.version;
  const name = `node-${version}-${platform}-${Deno.build.arch === "aarch64" ? "arm64" : "x64"}`;
  console.log(`Downloading Node ${version}…`);
  await Deno.mkdir(`${repo}.tools`, { recursive: true });
  const archive = await fetch(`https://nodejs.org/dist/${version}/${name}.tar.gz`);
  await Deno.writeFile(`${repo}.tools/${name}.tar.gz`, new Uint8Array(await archive.arrayBuffer()));
  await sh("tar", "-xzf", `${repo}.tools/${name}.tar.gz`, "-C", `${repo}.tools`);
  Deno.env.set("PATH", `${repo}.tools/${name}/bin:${Deno.env.get("PATH")}`);
}

const KEY_NAMES: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GEMINI_API_KEY",
  alibaba: "DASHSCOPE_API_KEY",
  fireworks: "FIREWORKS_API_KEY",
};

/**
 * The model to use, with its key from the .env file next to the notebooks. Without that key: the mock.
 * Only that file is read, so a key exported in your shell is never spent by running a notebook.
 */
export async function modelOrMock(model: string): Promise<{ model: string; apiKey?: string }> {
  const name = KEY_NAMES[model.split("/")[0]!];
  if (!name) throw new Error(`Use a model from ${Object.keys(KEY_NAMES).join(", ")}, as "provider/model-id".`);
  const apiKey = (await load({ envPath: new URL(".env", import.meta.url).pathname, export: false }))[name];
  console.log(apiKey ? `Using ${model}.` : `No ${name} in tutorials/.env, so the mock model plays the agent.`);
  return apiKey ? { model, apiKey } : { model: "mock" };
}

/** The same choice as environment variables, for a command that runs an app: `substation eval`, for one. */
export async function modelEnv(model: string): Promise<Record<string, string>> {
  const chosen = await modelOrMock(model);
  return { SUBSTATION_MODEL: chosen.model, ...(chosen.apiKey ? { [KEY_NAMES[model.split("/")[0]!]!]: chosen.apiKey } : {}) };
}

/** Hermes and the NeMo Agent Toolkit are Python and run through uv: installs it if you picked one of them. */
export async function harnessReady(harness: string): Promise<void> {
  if (harness !== "hermes" && harness !== "nat") return;
  if (await sh("uv", "--version").then(() => true, () => false)) return;
  await sh("sh", "-c", "curl -LsSf https://astral.sh/uv/install.sh | sh");
  Deno.env.set("PATH", `${Deno.env.get("HOME")}/.local/bin:${Deno.env.get("PATH")}`);
}
