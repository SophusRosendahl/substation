/**
 * Follows docs/your-own-app.md in a brand new app: a small React page and Express server in a folder outside this
 * repository, with the packages installed from the files npm would publish. The code comes from the guide itself, so a
 * mistake in the guide, a file missing from a package or a page that stays blank fails here first.
 */
import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const repo = path.resolve(import.meta.dirname, "../..");
const app = realpathSync(mkdtempSync(path.join(os.tmpdir(), "substation-new-app-")));
after(() => rmSync(app, { recursive: true, force: true }));

const guide = readFileSync(path.join(repo, "docs/your-own-app.md"), "utf8");
const blocks = [...guide.matchAll(/```\w+\n([\s\S]*?)```/g)].map((m) => m[1]!);
/** The one block of the guide with this text in it. */
function block(text: string): string {
  const found = blocks.filter((b) => b.includes(text));
  assert.equal(found.length, 1, `docs/your-own-app.md should have one code block with ${text}, not ${found.length}. Update docs/test/new-app.ts with the guide.`);
  return found[0]!;
}
function write(file: string, text: string): void {
  mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
  writeFileSync(path.join(app, file), text);
}

/** The app as it was before Substation, plus the guide's own blocks where it says to put them. */
function writeApp(): void {
  write("package.json", JSON.stringify({ name: "new-app", private: true, type: "module", scripts: JSON.parse(`{${block('"dev":')}}`) }));
  write("tsconfig.json", JSON.stringify({ compilerOptions: { target: "ES2023", lib: ["ES2023", "DOM", "DOM.Iterable"], module: "ESNext", moduleResolution: "bundler", jsx: "react-jsx", strict: true, noEmit: true, skipLibCheck: true, types: ["node", "vite/client"] }, include: ["src", "server", "agent", "server.ts"] }));
  write("vite.config.ts", `import react from "@vitejs/plugin-react";\nimport { defineConfig } from "vite";\nexport default defineConfig({ plugins: [react()] });\n`);
  write("index.html", `<!doctype html><div id="root"></div><script type="module" src="/src/main.tsx"></script>\n`);
  write("server/cases.ts", `
export const cases = [{ id: "c_1", title: "Where is my order?", replies: [] as { author: string; body: string }[] }];
export const getCase = (id: string) => cases.find((c) => c.id === id)!;
export const addReply = (id: string, author: string, body: string) => { getCase(id).replies.push({ author, body }); return getCase(id); };
`);
  write("server/api.ts", `
import express from "express";
import { addReply, getCase } from "./cases.js";
export const api = express();
api.get("/api/cases/:id", (req, res) => { res.json(getCase(req.params.id)); });
api.post("/api/cases/:id/replies", express.json(), (req, res) => { res.json(addReply(req.params.id, "Sam", req.body.body)); });
`);
  write("src/main.tsx", `
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
${block("import { AgentStatus, Proposals")}
type Case = { title: string; replies: { author: string; body: string }[] };
const api = {
  get: (id: string): Promise<Case> => fetch("/api/cases/" + id).then((r) => r.json()),
  reply: (id: string, body: string): Promise<Case> => fetch("/api/cases/" + id + "/replies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body }) }).then((r) => r.json()),
};
function CasePage({ id }: { id: string }) {
  const [item, setItem] = useState<Case>();
  const refetch = useCallback(() => { void api.get(id).then(setItem); }, [id]);
  useEffect(refetch, [refetch]);
  ${block("const agent = useAgentic")}
  return (
    <main>
      <h1>{item?.title}</h1>
      {item?.replies.map((r, i) => <p key={i}>{r.author}: {r.body}</p>)}
      <form onSubmit={(e) => { e.preventDefault(); void agent.replied(String(new FormData(e.currentTarget).get("text"))); }}><input name="text" /><button>Reply</button></form>
      ${block("<AgentStatus about=")}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<CasePage id="c_1" />);
`);
  for (const file of ["agent/tools.ts", "agent/interactions.ts", "agent/station.ts", "server.ts"]) write(file, block(`// ${file}\n`));
  write("agent/intent.yaml", block("# agent/intent.yaml\n"));
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

async function until<T>(what: string, fn: () => Promise<T | undefined | false>, ms = 40_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) {
    const value = await fn().catch(() => undefined);
    if (value) return value;
  }
  throw new Error(`Waited ${ms / 1000} s for ${what}.`);
}

/** Stops a program started with `detached`, and waits until it and everything it started are gone: they write in the app's folder. */
async function stop(program: ChildProcess): Promise<void> {
  const signal = (name: NodeJS.Signals | 0) => {
    try {
      return process.kill(-program.pid!, name);
    } catch (err) {
      return (err as NodeJS.ErrnoException).code !== "ESRCH"; // ESRCH: nothing left to signal
    }
  };
  signal("SIGTERM");
  const gone = () => until("a program to stop", async () => !signal(0), 10_000);
  await gone().catch(() => (signal("SIGKILL"), gone()));
}

const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && existsSync(p));

/** Opens the page in a headless Chrome, steered over its debugging port. */
async function openPage(chrome: string, url: string) {
  const profile = path.join(app, ".chrome");
  const browser = spawn(chrome, ["--headless", "--disable-gpu", "--no-sandbox", "--no-first-run", `--user-data-dir=${profile}`, "--remote-debugging-port=0", url], { stdio: "ignore", detached: true });
  const target = await until("Chrome to open the page", async () => {
    const port = readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
    const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
    return pages.find((p) => p.type === "page" && p.url.startsWith(url));
  });
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  let last = 0;
  return {
    evaluate(expression: string): Promise<any> {
      const id = ++last;
      return new Promise((resolve) => {
        const listen = ({ data }: MessageEvent) => {
          const answer = JSON.parse(String(data));
          if (answer.id !== id) return;
          socket.removeEventListener("message", listen);
          resolve(answer.result?.result?.value);
        };
        socket.addEventListener("message", listen);
        socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression } }));
      });
    },
    close: () => (socket.close(), stop(browser)),
  };
}

test("the guide works in a new app: it type-checks, passes check and eval, and a person can accept the agent's suggestion on the page", { timeout: 240_000 }, async (t) => {
  writeApp();
  const tarballs: string[] = [];
  // One after the other: each package builds before it is packed, and the later ones need the earlier ones' types.
  for (const name of ["core", "client", "engine", "react"]) {
    const { stdout } = await run("npm", ["pack", "--json", "--pack-destination", app], { cwd: path.join(repo, "packages", name) });
    tarballs.push(path.join(app, JSON.parse(stdout.slice(stdout.indexOf("[\n")))[0].filename));
  }
  await run("npm", ["install", "--no-audit", "--no-fund", ...tarballs, "zod", "vite", "tsx", "react", "react-dom", "express", "@vitejs/plugin-react", "typescript@5", "@types/react", "@types/react-dom", "@types/node@22", "@types/express"], { cwd: app });

  const env = { ...process.env, SUBSTATION_MODEL: "mock" };
  await Promise.all([
    run("npx", ["tsc", "--noEmit"], { cwd: app }).catch((err) => assert.fail(`The guide's code has type errors:\n${err.stdout}`)),
    run("npx", ["substation", "check"], { cwd: app, env }).catch((err) => assert.fail(`substation check failed:\n${err.stdout}${err.stderr}`)),
    run("npx", ["substation", "eval", "--mock"], { cwd: app, env }).catch((err) => assert.fail(`substation eval --mock failed:\n${err.stdout}${err.stderr}`)),
  ]);

  // A harness whose own package is not installed: the app says what to install, instead of starting without an agent.
  const noSdk = await run("npx", ["tsx", "server.ts"], { cwd: app, env: { ...env, SUBSTATION_HARNESS: "claude-agent", PORT: String(await freePort()) }, timeout: 20_000 }).then(() => "", (err) => String(err.stderr));
  assert.match(noSdk, /needs the Claude Agent SDK: npm install @anthropic-ai\/claude-agent-sdk/);

  const port = await freePort();
  const url = `http://localhost:${port}`;
  const dev = spawn("npm", ["run", "dev"], { cwd: app, env: { ...env, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let output = "";
  for (const stream of [dev.stdout, dev.stderr]) stream.on("data", (chunk) => (output += String(chunk)));
  let page: Awaited<ReturnType<typeof openPage>> | undefined;
  t.after(async () => {
    await page?.close(); // first: the app waits for open pages when it stops
    await stop(dev);
  });
  await until("the app to be ready", async () => output.includes("Ready.")).catch((err) => assert.fail(`${err.message}\n${output}`));
  assert.doesNotMatch(output, /ExperimentalWarning/);

  if (!chrome) return void assert.fail("No Chrome found to open the page with. Set CHROME_PATH to one.");
  page = await openPage(chrome, url);
  const { evaluate } = page;
  const shows = (what: string, expression: string) => until(what, () => evaluate(expression)).catch(async (err) => assert.fail(`${err.message} The page shows: ${await evaluate("document.body.innerText")}\n${output}`));
  await shows("the case on the page", `document.body.innerText.includes("Where is my order?")`);
  await evaluate(`document.querySelector("input").value = "@agent tell them it ships on Monday"; document.querySelector("form button").click()`);
  const accept = `[...document.querySelectorAll("button")].find((b) => b.textContent === "Accept")`;
  await shows("the agent's suggestion, with Accept", `!!${accept}`);
  assert.equal(await evaluate(`document.body.innerText.includes("Agent: ")`), false, "nothing is sent before a person accepts");
  await evaluate(`${accept}.click()`);
  await shows("the agent's reply on the case, after Accept", `document.body.innerText.includes("Agent: ")`);
});
