/**
 * Test support: start an app the way `npm run dev` does and drive it over HTTP, to test it end to end.
 *
 *   const app = await startApp(new URL("..", import.meta.url));
 *   after(() => app.stop());
 *   await app.post("/api/tickets/t_1/comments", { body: "@agent take this one" });
 *   await app.until("the ticket done", async () => (await app.json("/api/tickets/t_1")).status === "done");
 *
 * The app runs on the mocked model (unless SUBSTATION_MODEL is set), on a free port and a throwaway data folder.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** A run as the engine lists it (`GET /substation/runs?target=`). */
export interface RunSummary { id: string; status: string; inputs?: number[]; continues?: { approval: string } }
/** One entry of a run's detail: the prompt, a tool call with its result, or a progress line. */
export interface RunDetailLine { kind: string; tool?: string; result?: { status: string; reason?: string } }

export interface StartedApp {
  /** `http://localhost:<port>`. */
  url: string;
  /** GET a path of the app and parse the JSON; throws on a status that is not 2xx. */
  json(path: string, init?: RequestInit): Promise<any>;
  /** POST a JSON body. `user` is sent as the `x-user` header, for apps that read who is calling from it. */
  post(path: string, body: unknown, user?: string): Promise<any>;
  del(path: string): Promise<any>;
  /** Calls `fn` until it returns something truthy, and returns that. Throws after `ms` (default 30 s), saying what it waited for. */
  until<T>(what: string, fn: () => Promise<T | undefined | null | false>, ms?: number): Promise<T>;
  /** The agent's runs about an artifact, newest first. */
  runs(target: string): Promise<RunSummary[]>;
  /** A run's detail: its prompt and every tool call with the result. */
  detail(runId: string): Promise<RunDetailLine[]>;
  /** The logged events for an artifact, oldest first. */
  events(target: string): Promise<{ artifact: string; change: string }[]>;
  /** Stops the server and its worker, and removes the data folder. */
  stop(): Promise<void>;
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

/** Starts the app in `dir` (the folder with its `server.ts`) and waits until it answers. */
export async function startApp(dir: string | URL, options: { port?: number; mockDelayMs?: number; model?: "mock" | "app"; quiet?: boolean } = {}): Promise<StartedApp> {
  const cwd = typeof dir === "string" ? path.resolve(dir) : fileURLToPath(dir);
  const port = options.port ?? (Number(process.env.PORT) || (await freePort()));
  const base = `http://localhost:${port}`;
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "substation-test-"));
  const dev = spawn(process.execPath, ["--import", "tsx", "--no-warnings", "server.ts"], {
    cwd,
    // "app": the model the app would use itself (SUBSTATION_MODEL, else the first key in its .env, else the mock).
    // "mock" is the mock whatever the environment says; left out, SUBSTATION_MODEL decides.
    env: { ...(options.model === "app" ? {} : { SUBSTATION_MODEL: "mock" }), ...process.env, ...(options.model === "mock" ? { SUBSTATION_MODEL: "mock" } : {}), SUBSTATION_MOCK_DELAY_MS: String(options.mockDelayMs ?? 200), SUBSTATION_DATA_DIR: dataDir, PORT: String(port) },
    stdio: ["ignore", options.quiet ? "ignore" : "inherit", options.quiet ? "pipe" : "inherit"],
    detached: true, // its own process group, with the worker it starts
  });
  // Quiet: the app's errors are kept, to show when it does not start.
  let errors = "";
  dev.stderr?.on("data", (chunk) => (errors = (errors + String(chunk)).slice(-4000)));
  let exited: string | undefined;
  let stopping = false;
  dev.on("close", (code, signal) => {
    if (!stopping) exited = `The app's server exited (${signal ?? `code ${code}`}) before the test finished${options.quiet ? `:\n${errors.trim()}` : "; its output is above."}`;
  });
  const kill = () => {
    stopping = true;
    try {
      process.kill(-dev.pid!, "SIGTERM");
    } catch {
      // already gone
    }
  };
  process.on("exit", kill); // also when the test process is interrupted

  const json = async (url: string, init?: RequestInit) => {
    const res = await fetch(`${base}${url}`, init);
    if (!res.ok) throw new Error(`${url}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  async function until<T>(what: string, fn: () => Promise<T | undefined | null | false>, ms = 30_000): Promise<T> {
    const end = Date.now() + ms;
    let last: unknown;
    while (Date.now() < end) {
      if (exited) throw new Error(exited);
      try {
        const v = await fn();
        if (v) return v;
        last = undefined;
      } catch (err) {
        last = err;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Timed out after ${ms / 1000} s waiting for ${what}${last ? ` (last error: ${(last as Error).message})` : ""}.`);
  }
  async function events(target: string): Promise<{ artifact: string; change: string }[]> {
    const abort = new AbortController();
    const res = await fetch(`${base}/substation/events/stream?target=${encodeURIComponent(target)}&after=0`, { signal: abort.signal });
    if (!res.ok || !res.body) throw new Error(`events of ${target}: ${res.status}`);
    const found: { artifact: string; change: string }[] = [];
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
          const message = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (/^event: ready/m.test(message)) return found;
          const data = /^data: (.*)$/m.exec(message)?.[1];
          if (data) found.push(JSON.parse(data));
        }
      }
      throw new Error(`the stream for ${target} ended before "event: ready"`);
    } finally {
      abort.abort();
    }
  }

  const app: StartedApp = {
    url: base,
    json,
    post: (url, body, user = "u_sam") => json(url, { method: "POST", headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify(body) }),
    del: (url) => json(url, { method: "DELETE" }),
    until,
    runs: (target) => json(`/substation/runs?target=${encodeURIComponent(target)}`),
    detail: async (runId) => (await json(`/substation/runs/${runId}`)).detail,
    events,
    stop: async () => {
      kill();
      // It may have exited already, e.g. when it could not start.
      if (dev.exitCode === null && dev.signalCode === null) await new Promise((resolve) => {
        dev.once("exit", resolve);
        setTimeout(resolve, 5000).unref();
      });
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
  try {
    await until("the app's server", () => fetch(base).then(() => true));
  } catch (err) {
    await app.stop();
    throw err;
  }
  return app;
}

// Playing an app's intent file (agent/intent.yaml), as `substation eval` does.
export { runEval, type EvalReport, type EvalRow } from "./eval.js";
