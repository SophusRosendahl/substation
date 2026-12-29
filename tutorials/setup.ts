/**
 * What every notebook here needs before its first real cell: Node for the
 * agent's worker, the repo's packages built, uv for the Python harnesses, and
 * your model's API key, if there is one. Also puts a tutorial's code into
 * your app, and starts and stops that app. Runs in Deno's Jupyter kernel.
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

/** Runs a command to its end, without `await`, so the notebooks' cells stay one plain line. Throws with its output if it fails. */
function run(cmd: string, ...args: string[]): string {
  const out = new Deno.Command(cmd, { args, stdout: "piped", stderr: "piped" }).outputSync();
  const text = new TextDecoder().decode(out.stdout) + new TextDecoder().decode(out.stderr);
  if (!out.success) throw new Error(`${cmd} ${args.join(" ")} failed:\n${text}`);
  return text.trim();
}

/** Checks Node, installs the packages if they are missing, and prepares Substation. Says what it did. `tutorial` is the folder with the tutorial's code. */
export function setup(tutorial = "1-document-reviewer"): void {
  use(tutorial);
  node();
  console.log(`1. Node.js ${run("node", "--version")}`);
  if (!exists(`${repo}node_modules/vite`)) run("npm", "ci", "--prefix", repo);
  console.log("2. Packages installed");
  run("npm", "run", "build", "--prefix", repo);
  console.log("3. Substation prepared\n\nReady. Go on to the next cell.");
}

function exists(path: string): boolean {
  try {
    return Boolean(Deno.statSync(path));
  } catch {
    return false;
  }
}

/** The files a tutorial shows, and the app they go into. */
let PARTS: string, NAME: string, APP: string, PORT: string;

/** "2-team-chat" goes into the folder my-chat, on port 5182. */
function use(tutorial: string): void {
  PARTS = new URL(`./${tutorial}/`, import.meta.url).pathname;
  NAME = `my-${tutorial.split("-").at(-1)}`;
  APP = new URL(`./${NAME}/`, import.meta.url).pathname;
  PORT = String(5180 + Number(tutorial.split("-")[0]));
}
use("1-document-reviewer");

/** Copies the files of one part of the tutorial, e.g. "front-end", into your app. Files with the same name are replaced. */
export function addToApp(part: string): void {
  const copy = (from: string, to: string): string[] => {
    Deno.mkdirSync(to, { recursive: true });
    return [...Deno.readDirSync(from)].flatMap((entry) => {
      if (entry.isDirectory) return copy(`${from}/${entry.name}`, `${to}${entry.name}/`);
      Deno.copyFileSync(`${from}/${entry.name}`, `${to}${entry.name}`);
      return [`${to}${entry.name}`.slice(APP.length)];
    });
  };
  if (!exists(`${PARTS}${part}`)) throw new Error(`There is no "${part}". Use one of: ${[...Deno.readDirSync(PARTS)].map((e) => e.name).sort().join(", ")}.`);
  // Stopped first: an open window then waits for the app to come back, instead of reloading halfway.
  stop();
  console.log(`Added to ${NAME}:\n${copy(`${PARTS}${part}`, APP).sort().map((file) => `  ${file}`).join("\n")}`);
}

/** Whether this notebook has opened the app's window. */
let opened = false;

/** Starts your app, like `npm run dev` in its folder, and opens it in your browser. If it runs already, it starts again. */
export function startApp() {
  stop();
  // Another program there would answer instead of your app.
  if (new Deno.Command("curl", { args: ["--silent", "--output", "/dev/null", `http://localhost:${PORT}`] }).outputSync().success) {
    throw new Error(`Another program already uses port ${PORT}. Stop it, then run this cell again.`);
  }
  // In a process group of its own, so stopApp() stops everything it started. The number is kept in a file, for a restarted notebook.
  const child = new Deno.Command("sh", { args: ["-c", "exec npm run dev > app.log 2>&1"], cwd: APP, env: { PORT }, stdin: "null", stdout: "null", stderr: "null", detached: true }).spawn();
  child.unref();
  Deno.writeTextFileSync(`${APP}app.pid`, String(child.pid));
  const local = `http://localhost:${PORT}`;
  try {
    run("curl", "--silent", "--fail", "--output", "/dev/null", "--retry", "40", "--retry-delay", "1", "--retry-max-time", "40", "--retry-connrefused", `${local}/src/App.tsx`);
  } catch {
    stop();
    throw new Error(`Your app did not start. This is what it printed:\n${Deno.readTextFileSync(`${APP}app.log`)}`);
  }
  // In a codespace, localhost is not the reader's computer: link to the forwarded port.
  const [codespace, domain] = [Deno.env.get("CODESPACE_NAME"), Deno.env.get("GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN")];
  const url = codespace && domain ? `https://${codespace}-${PORT}.${domain}` : local;
  // A window that is open already reloads by itself.
  const again = opened;
  opened = true;
  if (url === local && !again && !Deno.env.get("CI")) new Deno.Command(Deno.build.os === "darwin" ? "open" : "xdg-open", { args: [url], stdout: "null", stderr: "null" }).outputSync();
  const text = again ? "Your app started again. Its window updates by itself. Closed it? Open" : "Your app is running. Open";
  return { [Symbol.for("Jupyter.display")]: () => ({ "text/html": `<p>${text} <a href="${url}" target="_blank"><b>${url}</b></a></p>`, "text/plain": `${text} ${url}` }) };
}

/** Stops your app. */
export function stopApp(): void {
  console.log(stop() ? "Your app is stopped." : "Your app was not running.");
}

/** Stops the app startApp() started, if it still runs. */
function stop(): boolean {
  if (!exists(`${APP}app.pid`)) return false;
  const pid = Deno.readTextFileSync(`${APP}app.pid`).trim();
  Deno.removeSync(`${APP}app.pid`);
  const ps = (...args: string[]) => new TextDecoder().decode(new Deno.Command("ps", { args, stdout: "piped", stderr: "null" }).outputSync().stdout);
  // The number may belong to another program by now.
  if (!ps("-p", pid, "-o", "command=").includes("npm run dev")) return false;
  // Without "--" before the group: Linux's sh does not take it.
  run("sh", "-c", `kill -TERM -${pid} || exit 1; for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 -${pid} 2>/dev/null || exit 0; sleep 0.3; done; kill -KILL -${pid} 2>/dev/null || true`);
  return true;
}

/** The agent's worker runs on Node 22.13+. Where it is missing, this downloads one into .tools/ at the repo root. */
function node(): void {
  const [major = 0, minor = 0] = nodeVersion().replace("v", "").split(".").map(Number);
  if (major > 22 || (major === 22 && minor >= 13)) return;
  const platform = Deno.build.os;
  if (platform !== "linux" && platform !== "darwin") throw new Error("Install Node.js 22.13+ from https://nodejs.org, then run this cell again.");
  const releases: { version: string }[] = JSON.parse(run("curl", "--silent", "--show-error", "--fail", "https://nodejs.org/dist/index.json"));
  const version = releases.find((r) => r.version.startsWith("v22."))!.version;
  const name = `node-${version}-${platform}-${Deno.build.arch === "aarch64" ? "arm64" : "x64"}`;
  Deno.mkdirSync(`${repo}.tools`, { recursive: true });
  run("curl", "--silent", "--show-error", "--fail", "--output", `${repo}.tools/${name}.tar.gz`, `https://nodejs.org/dist/${version}/${name}.tar.gz`);
  run("tar", "-xzf", `${repo}.tools/${name}.tar.gz`, "-C", `${repo}.tools`);
  Deno.env.set("PATH", `${repo}.tools/${name}/bin:${Deno.env.get("PATH")}`);
}

function nodeVersion(): string {
  try {
    return run("node", "--version");
  } catch {
    return "v0.0";
  }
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
  console.log(apiKey ? `The agent runs on ${model}.` : "The agent's answers are written in advance. No API key needed.");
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
