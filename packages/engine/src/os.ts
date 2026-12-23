/**
 * AgentOS: the agentic operating system of an app, as one object. It keeps
 * the event log (the engine), runs the agent on the harness and model you
 * pick, and serves your app with agentos connected.
 *
 *   const os = agentos({ harness: "pi", model: "anthropic/claude-sonnet-4-6", apiKey, api });
 *   await os.serve({ app: "./my-app" });         // your React app, your API, the engine and the agent
 *   os.tools(updateTicket);                      // what the agent may do
 *   os.add(myInteraction);                       // when it wakes and what it reads
 *
 * The first time a person tags @agent on a kind of change nothing handles yet
 * (`ticket.commented`), AgentOS sets up a starter for it: the agent reads the
 * item through your API's `GET /tickets/:id`, may use every tool given to
 * `os.tools()`, and starts on that change. An interaction you `add()` on the
 * same change replaces the starter.
 *
 * Everything you give it can change while it runs (in a notebook cell, say):
 * `add()` and `tools()` build a new engine on the same log, and the browser
 * and the worker move to it.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import {
  defineInteraction,
  defineResolver,
  parseArtifact,
  type ActionDefinition,
  type ArtifactRef,
  type EventInput,
  type EventType,
  type InteractionDefinition,
  type LogEvent,
  type RunView,
} from "@agentos/core";
import type { ViteDevServer } from "vite";
import { staticFiles, warnIfOpen, type AppApi } from "./app.js";
import { createEngine, type Engine } from "./engine.js";
import { createHandler, type HandlerOptions, type NodeHandler } from "./http.js";
import { readRoute, starterInstructions, WORD } from "./starter.js";
import { sqliteStorage } from "./storage.js";

/** The harnesses AgentOS runs the agent on. */
export const HARNESSES = ["pi", "claude-agent", "hermes", "nat"] as const;
export type Harness = (typeof HARNESSES)[number];

/** The environment variable each model provider's key goes in, for the worker. */
const KEY_VARIABLES: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GEMINI_API_KEY",
  alibaba: "DASHSCOPE_API_KEY",
};

export interface AgentOSOptions {
  /** Which harness runs the agent: "pi", "claude-agent", "hermes" or "nat" (Hermes and the NeMo Agent Toolkit need uv). Default: AGENTOS_HARNESS, else "pi". */
  harness?: Harness;
  /**
   * The model, as "provider/model-id" (e.g. "anthropic/claude-sonnet-4-6"), or "mock": a scripted stand-in that needs no key.
   * Default: AGENTOS_MODEL; else the worker takes the first provider with a key in the app's .env; else "mock".
   * A key that is only in the shell's environment is not used unless the model names its provider.
   */
  model?: string;
  /** The model provider's API key. It goes to the agent's worker only, never into the event log or the page. */
  apiKey?: string;
  /** Your app's API (made with appApi): served under its prefix by `serve()`, and what starters read items through. */
  api?: AppApi;
  /** Folder for the event log (`agentos.db`) and the worker's log. Default: AGENTOS_DATA_DIR, else `data`. */
  data?: string;
  /** Interactions to start with; `add()` adds more. */
  interactions?: InteractionDefinition[];
  /** Tools to start with; `tools()` adds more. */
  tools?: ActionDefinition[];
  /**
   * Set up a starter the first time a person tags @agent on a change nothing handles. Default: on in development,
   * off with NODE_ENV=production, where only the interactions you gave run.
   */
  starters?: boolean;
  /**
   * Who is calling the engine: the person behind a browser request (from your session cookie) and the agent's worker
   * (`AGENTOS_TOKEN`, sent as `Authorization: Bearer …`); see `createHandler`. Without it the engine trusts every
   * request, so set it before anyone but you can reach the server.
   */
  identify?: HandlerOptions["identify"];
}

export interface ServeOptions {
  /** Your app's folder: the Vite root, with its index.html and vite.config.ts (and in production its build, `dist`). */
  app: string;
  /** Default: PORT, else 5173. */
  port?: number;
  /** The address to listen on. Default: HOST, else "localhost", so only this machine reaches the server. */
  host?: string;
}

/** How a notebook shows a value: Jupyter frontends (Deno's kernel included) call this symbol. */
const DISPLAY = Symbol.for("Jupyter.display");
type Displayed<T> = T & { [DISPLAY]: () => Record<string, string> };
const displayed = <T extends object>(value: T, bundle: () => Record<string, string>): Displayed<T> => Object.assign(value, { [DISPLAY]: bundle });

export class AgentOS {
  readonly harness: Harness;
  /** The model; undefined when the worker picks it (the first provider key in the app's .env, else the mock). */
  readonly model: string | undefined;
  /** The dev server's address once `serve()` has started it. */
  url: string | undefined;
  readonly #apiKey: string | undefined;
  readonly #data: string;
  readonly #interactions: InteractionDefinition[];
  readonly #tools: ActionDefinition[];
  /** Changes AgentOS set up a starter for: `ticket.commented` → `ticket`. */
  readonly #starters = new Map<EventType, { type: string; change: string }>();
  readonly #startersOn: boolean;
  /** Starters being set up: `waitForAgent()` waits for them, so it sees the run they start. */
  readonly #settingUp = new Set<Promise<void>>();
  readonly #identify: HandlerOptions["identify"];
  #onSigterm: (() => void) | undefined;
  #onExit: (() => void) | undefined;
  #engine: Engine | undefined;
  readonly #api: AppApi | undefined;
  #vite: ViteDevServer | undefined;
  #server: Server | undefined;
  #worker: ChildProcess | undefined;

  constructor(options: AgentOSOptions = {}) {
    const harness = options.harness ?? ((process.env.AGENTOS_HARNESS || "pi") as Harness);
    if (!HARNESSES.includes(harness)) throw new Error(`Unknown harness "${harness}". Use one of: ${HARNESSES.join(", ")}.`);
    const model = options.model ?? (process.env.AGENTOS_MODEL || undefined);
    const provider = model?.split("/")[0] ?? "";
    if (model && model !== "mock" && !model.includes("/")) throw new Error(`model "${model}" needs its provider: "provider/model-id", e.g. "anthropic/claude-sonnet-4-6", or "mock".`);
    if (options.apiKey && (!model || model === "mock")) throw new Error(`An apiKey was given but no model: say which model it is for, e.g. model: "anthropic/claude-sonnet-4-6".`);
    if (options.apiKey && !KEY_VARIABLES[provider]) {
      throw new Error(`AgentOS does not know where ${provider}'s key goes. Use a model from ${Object.keys(KEY_VARIABLES).join(", ")}, or leave apiKey out and set the key in the environment.`);
    }
    this.harness = harness;
    this.model = model;
    this.#apiKey = options.apiKey || undefined;
    this.#api = options.api;
    // The API's routes record into this OS (ctx.os), whichever engine it runs on.
    this.#api?.attach(this);
    this.#data = path.resolve(options.data ?? (process.env.AGENTOS_DATA_DIR || "data"));
    this.#interactions = [...(options.interactions ?? [])];
    this.#tools = [...(options.tools ?? [])];
    this.#startersOn = options.starters ?? process.env.NODE_ENV !== "production";
    this.#identify = options.identify;
  }

  /** The engine that keeps the event log, built on first use and again after `add()` or `tools()`. */
  get engine(): Engine {
    return (this.#engine ??= this.#build());
  }

  /** The interactions the engine runs: yours, then the starters for changes yours don't cover. */
  get interactions(): readonly InteractionDefinition[] {
    return this.engine.interactions;
  }

  /** Adds interactions (or replaces ones with the same name). One on a change that has a starter replaces it. */
  add(...interactions: InteractionDefinition[]): this {
    for (const i of interactions) replaceByName(this.#interactions, i);
    this.#rebuild();
    return this;
  }

  /** Adds tools (or replaces ones with the same name): every starter offers them to the agent. */
  tools(...tools: ActionDefinition[]): this {
    for (const t of tools) replaceByName(this.#tools, t);
    this.#rebuild();
    return this;
  }

  /** Records a person's change, as your server does after a save (the browser records with useAgentic). */
  record(event: EventInput): Promise<LogEvent> {
    return this.engine.record(event);
  }

  /** The agent's runs on an artifact (`ticket:t_1`), newest first. */
  runs(target: ArtifactRef): Promise<RunView[]> {
    return this.engine.runs(target);
  }

  /** One run, with what the agent was told (`detail[0].system` and `.user`) and each tool call. */
  run(runId: string) {
    return this.engine.run(runId);
  }

  /** Waits until no run on `target` is queued or working, then returns the newest one. */
  async waitForAgent(target: ArtifactRef, timeoutMs = 120_000): Promise<Displayed<RunView>> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      // A starter being set up for the change just recorded queues its run when it is ready.
      while (this.#settingUp.size) await Promise.all(this.#settingUp);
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
   * Serves your app: its pages, its API, and the engine under /agentos, on
   * one port, then starts the agent's worker. In development the pages come
   * from Vite (with your vite.config.ts); with NODE_ENV=production, from the
   * build in `<app>/dist` (`vite build`). Returns the address; in a notebook
   * it shows the app. AGENTOS_WORKER=off starts no worker, for one you run
   * elsewhere (`agentos-worker` with AGENTOS_URL).
   */
  async serve({ app, port = Number(process.env.PORT) || 5173, host = process.env.HOST || "localhost" }: ServeOptions) {
    if (this.#vite || this.#server) await this.stop();
    const root = path.resolve(app);
    warnIfOpen(host, this.#identify);
    if (process.env.NODE_ENV === "production") await this.#serveBuild(root, port, host);
    else await this.#serveDev(root, port, host);
    this.url = `http://localhost:${port}`;
    console.log(`[agentos] Serving ${path.basename(root)} on ${this.url}`);
    if (process.env.AGENTOS_WORKER !== "off") this.#startWorker(root, `${this.url}/agentos`);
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
      plugins: [mount({ engine: () => this.engine, ...(api ? { api } : {}), ...(this.#identify ? { identify: this.#identify } : {}) })],
    });
    await this.#vite.listen();
  }

  async #serveBuild(root: string, port: number, host: string) {
    const api = this.#api;
    const assets = staticFiles(path.join(root, "dist"));
    // One handler per engine: add() and tools() replace it.
    let handler: { engine: Engine; handle: NodeHandler } | undefined;
    const engineHandler = () => {
      if (handler?.engine !== this.engine) handler = { engine: this.engine, handle: createHandler(this.engine, this.#identify ? { identify: this.#identify } : {}) };
      return handler.handle;
    };
    const server = createServer((req, res) => {
      const next = () => (api ? void api(req, res, () => assets(req, res)) : assets(req, res));
      void engineHandler()(req, res, next).catch(() => res.headersSent || res.writeHead(500).end());
    });
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, host, resolve));
    this.#server = server;
  }

  /** The served app: its address, and in a notebook the app itself. */
  view(page = "/") {
    if (!this.url) throw new Error("Nothing is served yet: call await os.serve({ app }) first.");
    const url = new URL(page, this.url).href;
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

  /** How the OS shows in a notebook: its setup at a glance (never the key). */
  [DISPLAY]() {
    const names = (list: readonly { name: string }[]) => (list.length ? list.map((x) => `\`${x.name}\``).join(", ") : "none yet");
    const rows = [
      ["Harness", this.harness],
      ["Model", !this.model ? "picked by the worker: the first provider key in the app's .env, else the mock" : this.model === "mock" ? "mock (a scripted stand-in, no key needed)" : this.model],
      ["API key", this.#apiKey ? "set" : this.model === "mock" ? "not needed" : "from the environment or .env"],
      ["Serving", this.url ?? "not yet: `await os.serve(...)`"],
      ["Interactions", names(this.interactions)],
      ["Tools", names(this.#tools)],
    ];
    return {
      "text/markdown": `**AgentOS**\n\n| | |\n|---|---|\n${rows.map(([k, v]) => `| ${k} | ${v} |`).join("\n")}`,
      "text/plain": rows.map(([k, v]) => `${k}: ${v}`).join("\n"),
    };
  }

  #build(): Engine {
    mkdirSync(this.#data, { recursive: true });
    const covered = new Set<string>(this.#interactions.map((i) => i.trigger.on));
    const starters = [...this.#starters.entries()].filter(([on]) => !covered.has(on)).map(([, s]) => this.#starter(s.type, s.change));
    const engine = createEngine({ interactions: [...this.#interactions, ...starters], storage: sqliteStorage(path.join(this.#data, "agentos.db")) });
    if (this.#startersOn) {
      engine.onUnmatched((event) => {
        const setUp = this.#setUpStarter(event)
          .catch((err: Error) => console.warn(`[agentos] Could not set up a starter for ${event.artifact} ${event.change}: ${err.message}`))
          .finally(() => this.#settingUp.delete(setUp));
        this.#settingUp.add(setUp);
      });
    }
    return engine;
  }

  /**
   * A new engine on the same log. The old one ends its streams and long polls, so the browser and the worker
   * reconnect to the new one, and closes once the calls it is in the middle of have finished: a tool call that is
   * running is not cut off (and run again when the worker retries it).
   */
  #rebuild(): Engine {
    const previous = this.#engine;
    this.#engine = this.#build();
    void previous?.retire();
    return this.#engine;
  }

  /** The starter for a person's @agent on a change nothing handles. */
  #starter(type: string, change: string): InteractionDefinition {
    const trigger: EventType = `${type}.${change}`;
    const api = this.#api;
    const read = api?.routes ? readRoute(type, api.routes) : undefined;
    const item = defineResolver({
      name: type,
      resolve: ({ trigger: event }) => {
        const id = parseArtifact(event.artifact).id;
        if (api && read) return api.request("GET", `${read.base}/${encodeURIComponent(id)}`);
        throw new Error(`The app's API has no GET /${type}s/:id to read the ${type} ${id} through. Add that route, or give the agent a resolver with os.add(defineInteraction(...)).`);
      },
    });
    return defineInteraction({
      name: trigger,
      trigger: { on: trigger, when: (e) => e.meta?.mentionsAgent === true },
      context: [item],
      instructions: starterInstructions(type),
      actions: [...this.#tools],
    });
  }

  async #setUpStarter(event: LogEvent) {
    if (event.meta?.mentionsAgent !== true || event.actor.kind !== "human") return;
    const { type } = parseArtifact(event.artifact);
    const trigger: EventType = `${type}.${event.change}`;
    if (this.#starters.has(trigger)) return;
    // A starter is for an ordinary kind of change (ticket.commented), not for whatever text a request carries.
    if (!WORD.test(type) || !WORD.test(event.change)) return;
    this.#starters.set(trigger, { type, change: event.change });
    // After the engine has finished recording this change.
    await new Promise((r) => setTimeout(r, 0));
    const engine = this.#rebuild();
    const read = this.#api?.routes ? readRoute(type, this.#api.routes) : undefined;
    console.log(
      `[agentos] Nothing handled ${trigger}, so AgentOS set up a starter: the agent reads the ${type}` +
        (read ? ` through your ${read.route}` : "") +
        `, may use the tools you give os.tools(), and is starting on this comment. os.add() an interaction on ${trigger} to replace it.`,
    );
    await engine.retrigger(event.seq).catch((err: Error) => console.warn(`[agentos] Could not start the agent on ${trigger}: ${err.message}`));
  }

  #startWorker(root: string, url: string) {
    const file = resolveWorker(root);
    const [provider = ""] = this.model?.split("/") ?? [];
    const env: Record<string, string | undefined> = { ...process.env, AGENTOS_URL: url, AGENTOS_HARNESS: this.harness };
    if (this.model) env.AGENTOS_MODEL = this.model;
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
    }
    worker.on("error", (err) => console.error(`[agentos] Could not start the agent's worker: ${err.message}. It needs Node 22.13+ on the PATH.`));
    worker.on("exit", (code, signal) => {
      if (this.#worker === worker && signal !== "SIGTERM") console.error(`[agentos] The agent's worker stopped (${code ?? signal}). See ${path.join(this.#data, "worker.log")}.`);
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

function replaceByName<T extends { name: string }>(list: T[], item: T) {
  const at = list.findIndex((x) => x.name === item.name);
  if (at >= 0) list[at] = item;
  else list.push(item);
}

/** The worker that ships with @agentos/client, from the app's folder or this package's. */
function resolveWorker(root: string): string {
  for (const from of [path.join(root, "package.json"), path.resolve("package.json"), import.meta.filename]) {
    try {
      return createRequire(from).resolve("@agentos/client/worker");
    } catch {
      // try the next location
    }
  }
  throw new Error("AgentOS runs the agent with @agentos/client's worker: npm install @agentos/client.");
}

/**
 * Starts agentos for an app: the one way in.
 *
 *   const os = agentos({ interactions, api });
 *   await os.serve({ app: import.meta.dirname });
 */
export function agentos(options: AgentOSOptions = {}): AgentOS {
  return new AgentOS(options);
}
