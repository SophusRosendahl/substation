/**
 * Substation: the agentic operating system of an app, as one object. It keeps
 * the event log (the engine), runs the agent on the harness and model you
 * pick, and serves your app with Substation connected.
 *
 *   const station = new Substation({ interactions, api, harness: "pi", model: "anthropic/claude-sonnet-4-6", apiKey });
 *   await station.serve({ app: "./my-app" });         // your React app, your API, the engine and the agent
 *   await station.serve();                            // the same without a front end
 *
 * What the agent does is in the interactions you give it: each says what
 * wakes the agent, what it reads and which tools it may call.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import type { ArtifactRef, EventInput, InteractionDefinition, LogEvent, RunView } from "@substation-ai/core";
import type { ViteDevServer } from "vite";
import { staticFiles, warnIfOpen, type AppApi, type ServerApp } from "./app.js";
import { createEngine, type Engine } from "./engine.js";
import { createHandler, type HandlerOptions, type NodeHandler } from "./http.js";
import { loadIntent, withIntent } from "./intent.js";
import { sqliteStorage } from "./storage.js";

/** A variable in the .env of the folder the app runs in, if that file sets it. */
function envFileValue(name: string): string | undefined {
  const file = path.resolve(".env");
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8"))[name] || undefined : undefined;
}

/** The harnesses Substation runs the agent on. */
export const HARNESSES = ["pi", "claude-agent", "hermes", "nat"] as const;
export type Harness = (typeof HARNESSES)[number];

/** The environment variable each model provider's key goes in, for the worker. */
const KEY_VARIABLES: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GEMINI_API_KEY",
  alibaba: "DASHSCOPE_API_KEY",
  fireworks: "FIREWORKS_API_KEY",
};

export interface SubstationOptions {
  /** Which harness runs the agent: "pi", "claude-agent", "hermes" or "nat" (Hermes and the NeMo Agent Toolkit need uv). Default: SUBSTATION_HARNESS, else "pi". */
  harness?: Harness;
  /**
   * The model, as "provider/model-id" (e.g. "anthropic/claude-sonnet-4-6"), or "mock": a scripted stand-in that needs no key.
   * Default: SUBSTATION_MODEL; else the worker takes the first provider with a key in the app's .env; else "mock".
   * A key that is only in the shell's environment is not used unless the model names its provider.
   */
  model?: string;
  /** The model provider's API key. It goes to the agent's worker only, never into the event log or the page. */
  apiKey?: string;
  /**
   * Your app's API: made with appApi, or the Express or Connect app you already have. `serve()` serves it with the page,
   * on one port. An existing app is passed as it is, without calling its `listen()`.
   */
  api?: AppApi | ServerApp;
  /** Folder for the event log (`substation.db`) and the worker's log. Default: SUBSTATION_DATA_DIR, else `data`. */
  data?: string;
  /** What the agent does: each interaction says what wakes it, what it reads and which tools it may call. */
  interactions?: InteractionDefinition[];
  /**
   * The app's intent file (agent/intent.yaml): its cases are added to the instructions of the interactions they are for,
   * and `substation eval` plays them. E.g. `new URL("./intent.yaml", import.meta.url)`. Until the file exists its cases are missing, and `serve()` and `substation check` say so.
   */
  intent?: string | URL;
  /**
   * Who is calling the engine: the person behind a browser request, from your session cookie, or undefined. Without it the
   * engine trusts every request, so set it before anyone but you can reach the server. The agent's worker is let in by
   * itself; for a worker you start elsewhere, set the same SUBSTATION_TOKEN there and here.
   */
  identify?: HandlerOptions["identify"];
}

export interface ServeOptions {
  /**
   * Your app's folder: the Vite root, with its index.html and vite.config.ts (and in production its build, `dist`).
   * Leave it out when there is no front end: then only the engine, your API and the agent run.
   */
  app?: string;
  /** Default: PORT, else 5173. */
  port?: number;
  /** The address to listen on. Default: HOST, else "localhost", so only this machine reaches the server. */
  host?: string;
  /** What to try first, printed with the address once the app and the agent are ready: `Select a clause and comment "@agent …"`. */
  hint?: string;
}

/** How a notebook shows a value: Jupyter frontends (Deno's kernel included) call this symbol. */
const DISPLAY = Symbol.for("Jupyter.display");
type Displayed<T> = T & { [DISPLAY]: () => Record<string, string> };
const displayed = <T extends object>(value: T, bundle: () => Record<string, string>): Displayed<T> => Object.assign(value, { [DISPLAY]: bundle });

export class Substation {
  readonly harness: Harness;
  /** The model; undefined when the worker picks it (the first provider key in the app's .env, else the mock). */
  readonly model: string | undefined;
  /** The dev server's address once `serve()` has started it. */
  url: string | undefined;
  readonly #apiKey: string | undefined;
  readonly #data: string;
  readonly #interactions: InteractionDefinition[];
  /** The intent file given, whether it exists or not. */
  readonly intentFile: string | undefined;
  /** Who may call the engine: people through `identify`, the worker with its token. */
  readonly #access: Pick<HandlerOptions, "identify" | "token">;
  #onSigterm: (() => void) | undefined;
  #onExit: (() => void) | undefined;
  #engine: Engine | undefined;
  readonly #api: AppApi | ServerApp | undefined;
  #vite: ViteDevServer | undefined;
  #server: Server | undefined;
  /** Whether serve() was given an app with pages to show. */
  #pages = false;
  #worker: ChildProcess | undefined;

  constructor(options: SubstationOptions = {}) {
    // The harness `substation setup` saved in the app's .env counts too (the app runs in its folder).
    const harness = options.harness ?? ((process.env.SUBSTATION_HARNESS || envFileValue("SUBSTATION_HARNESS") || "pi") as Harness);
    if (!HARNESSES.includes(harness)) throw new Error(`Unknown harness "${harness}". Use one of: ${HARNESSES.join(", ")}.`);
    const model = options.model ?? (process.env.SUBSTATION_MODEL || undefined);
    const provider = model?.split("/")[0] ?? "";
    if (model && model !== "mock" && !model.includes("/")) throw new Error(`model "${model}" needs its provider: "provider/model-id", e.g. "anthropic/claude-sonnet-4-6", or "mock".`);
    if (options.apiKey && (!model || model === "mock")) throw new Error(`An apiKey was given but no model: say which model it is for, e.g. model: "anthropic/claude-sonnet-4-6".`);
    if (options.apiKey && !KEY_VARIABLES[provider]) {
      throw new Error(`Substation does not know where ${provider}'s key goes. Use a model from ${Object.keys(KEY_VARIABLES).join(", ")}, or leave apiKey out and set the key in the environment.`);
    }
    this.harness = harness;
    this.model = model;
    this.#apiKey = options.apiKey || undefined;
    this.#api = options.api;
    // The API's routes record into this Substation (ctx.station), whichever engine it runs on.
    if (this.#api && "attach" in this.#api) this.#api.attach(this);
    this.#data = path.resolve(options.data ?? (process.env.SUBSTATION_DATA_DIR || "data"));
    this.intentFile = options.intent === undefined ? undefined : options.intent instanceof URL || String(options.intent).startsWith("file:") ? fileURLToPath(options.intent) : path.resolve(String(options.intent));
    const intent = this.intentFile && existsSync(this.intentFile) ? loadIntent(this.intentFile) : undefined;
    this.#interactions = intent ? withIntent([...(options.interactions ?? [])], intent) : [...(options.interactions ?? [])];
    this.#access = options.identify ? { identify: options.identify, token: process.env.SUBSTATION_TOKEN || envFileValue("SUBSTATION_TOKEN") || randomBytes(32).toString("hex") } : {};
  }

  /** The engine that keeps the event log, built on first use. */
  get engine(): Engine {
    return (this.#engine ??= this.#build());
  }

  /** The interactions the engine runs. */
  get interactions(): readonly InteractionDefinition[] {
    return this.engine.interactions;
  }

  /** Records a person's change, as your server does after a save (the browser records with useAgentic). */
  record(event: EventInput): Promise<LogEvent> {
    return this.engine.record(event);
  }

  /** The agent's runs on an artifact (`ticket:t_1`), newest first. */
  runs(target: ArtifactRef): Promise<RunView[]> {
    return this.engine.runs(target);
  }

  /** The event log, oldest first: every change people and the agent made, or only those on one artifact (`ticket:t_1`). */
  async events(target?: ArtifactRef): Promise<Displayed<LogEvent[]>> {
    const { storage } = this.engine;
    const events = target ? await storage.eventsFor([target]) : await storage.allEvents();
    const rows = events.map((e) => [e.seq, e.artifact, e.change, e.actor.name ?? e.actor.id, typeof e.meta?.status === "string" ? e.meta.status : ""]);
    return displayed(events, () => ({
      "text/markdown": `| # | Item | Change | By | Status |\n|---|---|---|---|---|\n${rows.map((row) => `| ${row.join(" | ")} |`).join("\n")}`,
      "text/plain": rows.map((row) => row.join("  ")).join("\n"),
    }));
  }

  /** One run, with what the agent was told (`detail[0].system` and `.user`) and each tool call. */
  run(runId: string) {
    return this.engine.run(runId);
  }

  /** Waits until no run on `target` is queued or working, then returns the newest one. */
  async waitForAgent(target: ArtifactRef, timeoutMs = 120_000): Promise<Displayed<RunView>> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const runs = await this.runs(target);
      const busy = runs.some((r) => r.status === "queued" || r.status === "running");
      if (!busy && runs[0]) {
        const run = runs[0];
        return displayed(run, () => ({ "text/markdown": `**Agent** · run ${run.status}\n\n${run.summary ?? ""}`, "text/plain": `${run.status}: ${run.summary ?? ""}` }));
      }
      if (Date.now() > end) throw new Error(`The agent was still working on ${target} after ${timeoutMs / 1000} s. Its log is in ${path.join(this.#data, "worker.log")}.`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  /**
   * Serves your app: its pages, its API, and the engine under /substation, on
   * one port, then starts the agent's worker. In development the pages come
   * from Vite (with your vite.config.ts); with NODE_ENV=production, from the
   * build in `<app>/dist` (`vite build`). Without `app` there are no pages,
   * only the API, the engine and the worker. Returns the address; in a
   * notebook it shows the app. SUBSTATION_WORKER=off starts no worker, for one you run
   * elsewhere (`substation-worker` with SUBSTATION_URL).
   */
  async serve({ app, port = Number(process.env.PORT) || 5173, host = process.env.HOST || "localhost", hint }: ServeOptions = {}) {
    if (this.#vite || this.#server) await this.stop();
    const root = path.resolve(app ?? ".");
    warnIfOpen(host, this.#access.identify);
    if (this.intentFile && !existsSync(this.intentFile)) console.warn(`[substation] ${this.intentFile} does not exist, so the agent gets no cases. Check the path, or run \`npx substation intent\` to create the file.`);
    if (process.env.SUBSTATION_WORKER !== "off") requireHarness(this.harness, root);
    this.#pages = app !== undefined;
    if (app === undefined) await this.#serveNode(port, host);
    else if (process.env.NODE_ENV === "production") await this.#serveNode(port, host, staticFiles(path.join(root, "dist")));
    else await this.#serveDev(root, port, host);
    this.url = `http://localhost:${port}`;
    console.log(`[substation] Serving ${app === undefined ? "the engine" : path.basename(root)} on ${this.url}`);
    if (process.env.SUBSTATION_WORKER !== "off") this.#startWorker(root, `${this.url}/substation`, hint);
    return this.view();
  }

  async #serveDev(root: string, port: number, host: string) {
    const api = this.#api;
    const { createServer: createVite } = await import("vite");
    const { mount } = await import("./vite.js");
    this.#vite = await createVite({
      root,
      server: { port, host, strictPort: true },
      logLevel: "warn",
      plugins: [mount({ engine: () => this.engine, ...(api ? { api } : {}), access: this.#access })],
    });
    await this.#vite.listen();
  }

  /** Without Vite: the engine and the API, and the web build's files when there is one. */
  async #serveNode(port: number, host: string, assets: ReturnType<typeof staticFiles> = noPages) {
    const api = this.#api;
    // One handler per engine: stop() closes the engine, and the next use builds a new one.
    let handler: { engine: Engine; handle: NodeHandler } | undefined;
    const engineHandler = () => {
      if (handler?.engine !== this.engine) handler = { engine: this.engine, handle: createHandler(this.engine, this.#access) };
      return handler.handle;
    };
    const server = createServer((req, res) => {
      const pages = (err?: unknown) => {
        if (!err) return assets(req, res);
        console.error(err);
        if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "The app's API failed. See the server's log." }));
      };
      const next = () => (api ? void api(req, res, pages) : assets(req, res));
      void engineHandler()(req, res, next).catch(() => res.headersSent || res.writeHead(500).end());
    });
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, host, resolve));
    this.#server = server;
  }

  /** The served app: its address, and in a notebook the app itself (without a front end, a line saying what runs). */
  view(page = "/") {
    if (!this.url) throw new Error("Nothing is served yet: call await station.serve({ app }) first, or await station.serve() without a front end.");
    const url = new URL(page, this.url).href;
    if (!this.#pages) {
      const line = `The agent is running (${this.harness}, ${this.model ?? "model picked by the worker"}). No front end is served.`;
      return displayed({ url }, () => ({ "text/markdown": line, "text/plain": line }));
    }
    return displayed(
      { url },
      () => ({
        "text/html": `<p><a href="${url}" target="_blank">${url}</a></p><iframe src="${url}" width="100%" height="480" style="border:1px solid #ddd;border-radius:8px"></iframe>`,
        "text/plain": url,
      }),
    );
  }

  /** Stops the worker and the server, and closes the engine once the calls in progress have finished. */
  async stop(): Promise<void> {
    this.#worker?.kill("SIGTERM");
    this.#worker = undefined;
    if (this.#onSigterm) process.off("SIGTERM", this.#onSigterm);
    if (this.#onExit) process.off("exit", this.#onExit);
    this.#onSigterm = this.#onExit = undefined;
    await this.#vite?.close();
    this.#vite = undefined;
    const server = this.#server;
    this.#server = undefined;
    if (server) await new Promise((resolve) => server.close(resolve));
    this.url = undefined;
    const engine = this.#engine;
    this.#engine = undefined;
    await engine?.retire();
  }

  /** How it shows in a notebook: its setup at a glance (never the key). */
  [DISPLAY]() {
    const names = (list: readonly { name: string }[]) => (list.length ? list.map((x) => `\`${x.name}\``).join(", ") : "none yet");
    const rows = [
      ["Harness", this.harness],
      ["Model", !this.model ? "picked by the worker: the first provider key in the app's .env, else the mock" : this.model === "mock" ? "mock (a scripted stand-in, no key needed)" : this.model],
      ["API key", this.#apiKey ? "set" : this.model === "mock" ? "not needed" : "from the environment or .env"],
      ["Serving", this.url ?? "not yet: `await station.serve(...)`"],
      ["Interactions", names(this.interactions)],
      ["Tools", names([...new Map(this.interactions.flatMap((i) => i.tools).map((t) => [t.name, t])).values()])],
    ];
    return {
      "text/markdown": `**Substation**\n\n| | |\n|---|---|\n${rows.map(([k, v]) => `| ${k} | ${v} |`).join("\n")}`,
      "text/plain": rows.map(([k, v]) => `${k}: ${v}`).join("\n"),
    };
  }

  #build(): Engine {
    mkdirSync(this.#data, { recursive: true });
    return createEngine({ interactions: this.#interactions, storage: sqliteStorage(path.join(this.#data, "substation.db")) });
  }

  #startWorker(root: string, url: string, hint?: string) {
    const file = resolveWorker(root);
    const [provider = ""] = this.model?.split("/") ?? [];
    const env: Record<string, string | undefined> = { ...process.env, SUBSTATION_URL: url, SUBSTATION_HARNESS: this.harness };
    if (this.#access.token) env.SUBSTATION_TOKEN = this.#access.token;
    if (this.model) env.SUBSTATION_MODEL = this.model;
    if (this.#apiKey) env[KEY_VARIABLES[provider]!] = this.#apiKey;
    // The data folder may not exist yet: the engine creates it on first use, which can be after the worker starts.
    mkdirSync(this.#data, { recursive: true });
    const log = createWriteStream(path.join(this.#data, "worker.log"), { flags: "a" });
    // Under Deno (a notebook kernel), process.execPath is deno: the worker runs on Node.
    const node = "deno" in process.versions ? "node" : process.execPath;
    // In the app's folder, so it reads the app's .env.
    const worker = spawn(node, [file], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    worker.stdout?.pipe(log);
    worker.stderr?.pipe(log);
    // Outside a notebook kernel, its lines show in the terminal too.
    if (!("deno" in process.versions)) {
      worker.stdout?.pipe(process.stdout);
      worker.stderr?.pipe(process.stderr);
      // The last thing a person sees after starting the app: where to go and what to try.
      const ready = (chunk: Buffer) => {
        if (!String(chunk).includes("waiting for runs")) return;
        worker.stdout?.off("data", ready);
        setImmediate(() => console.log(`\n  Ready. Open ${this.url}${hint ? `\n  Try:  ${hint}` : ""}\n`));
      };
      worker.stdout?.on("data", ready);
    }
    worker.on("error", (err) => console.error(`[substation] Could not start the agent's worker: ${err.message}. It needs Node 22.13+ on the PATH.`));
    worker.on("exit", (code, signal) => {
      if (this.#worker === worker && signal !== "SIGTERM") console.error(`[substation] The agent's worker stopped (${code ?? signal}). See ${path.join(this.#data, "worker.log")}.`);
    });
    this.#worker = worker;
    // One pair of listeners per OS, removed by stop(): serving again does not add more.
    if (!this.#onExit) process.once("exit", (this.#onExit = () => this.#worker?.kill("SIGTERM")));
    // A server stopped with SIGTERM (a process manager, a test run) stops its worker and closes the engine first.
    // Only when nothing else handles SIGTERM: an app with its own handler decides when to exit.
    if (!this.#onSigterm && !process.listenerCount("SIGTERM")) {
      process.once(
        "SIGTERM",
        (this.#onSigterm = () => {
          this.#onSigterm = undefined;
          const exit = () => process.exit(143);
          setTimeout(exit, 5_000).unref();
          void this.stop().then(exit, exit);
        }),
      );
    }
  }
}

/** Answers paths outside the engine and the API when there is no front end. */
const noPages: ReturnType<typeof staticFiles> = (_req, res) => {
  res.writeHead(404, { "content-type": "text/plain" }).end("No front end is served here. Pass its folder: station.serve({ app }).");
};

/** Says what to install when the harness's own package is missing, before anything is served. (Pi comes with Substation.) */
function requireHarness(harness: Harness, root: string): void {
  if (harness !== "claude-agent") return;
  try {
    createRequire(resolveWorker(root)).resolve("@anthropic-ai/claude-agent-sdk");
  } catch (err) {
    // Any other error means it is there, but not made for require().
    if ((err as NodeJS.ErrnoException).code !== "MODULE_NOT_FOUND") return;
    throw new Error('The harness "claude-agent" needs the Claude Agent SDK: npm install @anthropic-ai/claude-agent-sdk. Then start the app again.');
  }
}

/** The worker that ships with @substation-ai/client, from the app's folder or this package's. */
function resolveWorker(root: string): string {
  for (const from of [path.join(root, "package.json"), path.resolve("package.json"), import.meta.filename]) {
    try {
      return createRequire(from).resolve("@substation-ai/client/worker");
    } catch {
      // try the next location
    }
  }
  throw new Error("Substation runs the agent with @substation-ai/client's worker: npm install @substation-ai/client.");
}
