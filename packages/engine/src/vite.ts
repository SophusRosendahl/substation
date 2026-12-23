/**
 * Vite plugin: mounts the engine's HTTP handlers in the dev server and starts
 * the harness worker as a child process, so `npm run dev` is one command.
 *
 *   // vite.config.ts
 *   plugins: [agentos({ api: "./server/api.ts", worker: "@agentos/client/worker" })]
 *
 * The engine module is `./agent/engine.ts` unless `engine` names another. When
 * it does not exist yet, the first request to the engine (the browser
 * connecting, a worker claiming) writes it, with an empty
 * agent/interactions.ts: see `scaffoldEngine`. An app that only uses `api`
 * gets no agent/ folder.
 *
 * Editing a file the engine module imports (agent/*.ts) re-runs it and creates
 * a new engine. The plugin then closes the old one: its live streams end (the
 * browser reconnects to the new engine) and pending claims return (the worker
 * claims again), so nothing keeps running on stale code.
 *
 * The first time a person tags @agent on a kind of change no interaction
 * handles (`ticket.commented`), the plugin writes a starter agent setup for it
 * into agent/ (see `scaffoldAgent`) and starts the agent on that change once
 * the engine has reloaded. `scaffold: false` (or AGENTOS_SCAFFOLD=off) turns this off.
 *
 * Set AGENTOS_WORKER=off to start no worker, e.g. to drive runs by hand over
 * HTTP (claim, call tools, finish) while developing a harness, or to a path
 * (from the Vite root) to start that worker instead of `worker`. With no
 * `worker` option, no worker starts.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { CONTRACT_VERSION, ENGINE_HEADER } from "@agentos/core";
import type { Plugin, ViteDevServer } from "vite";
import type { LogEvent } from "@agentos/core";
import type { AppApi } from "./app.js";
import type { Engine } from "./engine.js";
import { createHandler, type HandlerOptions, type NodeHandler } from "./http.js";
import { scaffoldAgent, scaffoldEngine } from "./scaffold.js";

export interface AgentosViteOptions {
  /**
   * Module (relative to the Vite root) that exports `engine`, created with createEngine(). Default `./agent/engine.ts`,
   * written on the first engine request when missing. AgentOS passes a function that returns its current engine instead.
   */
  engine?: string | (() => Engine);
  /** Module (relative to the Vite root) that exports `api`, the app's own API made with appApi(), or the API itself; served under its prefix. */
  api?: string | AppApi;
  /**
   * Harness worker, started with node: a script relative to the Vite root (TypeScript runs through tsx), or a
   * package's worker such as `@agentos/client/worker`. Omit, or set AGENTOS_WORKER=off, to start no worker.
   */
  worker?: string;
  /** Who is calling the engine (see `createHandler`). */
  identify?: HandlerOptions["identify"];
  /** Mount path. Default `/agentos`. */
  basePath?: string;
  /** Write a starter agent setup for a change no interaction handles, the first time a person tags @agent on it. Default true. */
  scaffold?: boolean;
}

export function agentos(options: AgentosViteOptions): Plugin {
  const basePath = options.basePath ?? "/agentos";
  const engineModule = typeof options.engine === "string" ? options.engine : "./agent/engine.ts";
  const engineOf = typeof options.engine === "function" ? options.engine : undefined;
  let child: ChildProcess | undefined;
  let current: { engine: Engine; handler: NodeHandler } | undefined;
  let devServer: ViteDevServer | undefined;
  let stopping = false;
  /** Changes a starter setup was written for, waiting for the reloaded engine to start them. */
  const waiting = new Map<string, number>();

  async function scaffold(server: ViteDevServer, event: LogEvent) {
    const trigger = `${event.artifact.slice(0, event.artifact.lastIndexOf(":"))}.${event.change}`;
    if (event.meta?.mentionsAgent !== true || event.actor.kind !== "human" || waiting.has(trigger)) return;
    waiting.set(trigger, event.seq);
    let api: { module: string; routes: readonly string[] } | undefined;
    if (typeof options.api === "string") {
      const mod = (await server.ssrLoadModule(options.api).catch(() => ({}))) as { api?: AppApi };
      if (mod.api?.routes) api = { module: options.api, routes: mod.api.routes };
    }
    const { written, skipped } = scaffoldAgent({ root: server.config.root, event, ...(api ? { api } : {}) });
    if (skipped) {
      waiting.delete(trigger);
      server.config.logger.warn(`[agentos] ${trigger} has no interaction: ${skipped}`);
      return;
    }
    server.config.logger.info(`[agentos] ${trigger} had no interaction, so agentos wrote ${written.join(", ")}. They are yours: edit them.`);
  }

  /** Starts the changes a starter setup was written for, once the engine has their interaction. */
  async function startWaiting(engine: Engine) {
    for (const [trigger, seq] of waiting) {
      if (!engine.interactions.some((i) => i.trigger.on === trigger)) continue;
      waiting.delete(trigger);
      await engine.retrigger(seq).catch((err: Error) => {
        // Still waiting: the next engine load tries again.
        waiting.set(trigger, seq);
        devServer?.config.logger.warn(`[agentos] Could not start the agent on ${trigger} yet: ${err.message}`);
      });
    }
  }

  async function load(server: ViteDevServer): Promise<NodeHandler> {
    if (engineOf) return use(server, engineOf());
    // The first request to the engine (the browser connecting, a worker claiming) writes it if the app has none yet.
    const { written } = scaffoldEngine(server.config.root, engineModule);
    if (written.length) server.config.logger.info(`[agentos] No engine yet, so agentos wrote ${written.join(" and ")}. They are yours: edit them.`);
    const mod = (await server.ssrLoadModule(engineModule)) as { engine?: Engine };
    if (!mod.engine) {
      throw new Error(`${engineModule} must export \`engine\`: export const engine = createEngine({ interactions, storage }).`);
    }
    return use(server, mod.engine);
  }

  /** The handler for `engine`; a new engine replaces the previous one, which is closed. */
  async function use(server: ViteDevServer, engine: Engine): Promise<NodeHandler> {
    if (current?.engine !== engine) {
      const previous = current?.engine;
      current = { engine, handler: createHandler(engine, { basePath, ...(options.identify ? { identify: options.identify } : {}) }) };
      // Calls in progress on the previous engine (another load starting a waiting change, a tool call) finish before it closes.
      void previous?.retire();
      if (!engineOf && options.scaffold !== false && process.env.AGENTOS_SCAFFOLD !== "off") {
        engine.onUnmatched((event) => void scaffold(server, event).catch((err: Error) => server.config.logger.error(`[agentos] Could not write a starter agent setup: ${err.message}`)));
        await startWaiting(engine);
      }
    }
    return current.handler;
  }

  function workerCommand(root: string, worker: string): string[] | undefined {
    let file = path.resolve(root, worker);
    // A package's worker, e.g. @agentos/client/worker, resolved from the app.
    if (!worker.startsWith(".") && !path.isAbsolute(worker)) {
      try {
        file = createRequire(path.join(root, "package.json")).resolve(worker);
      } catch {
        // not a package: a path relative to the root
      }
    }
    if (/\.(c|m)?js$/.test(file)) return [file];
    for (const from of [path.join(root, "package.json"), import.meta.filename]) {
      try {
        return ["--import", createRequire(from).resolve("tsx"), file];
      } catch {
        // try the next location
      }
    }
    return undefined;
  }

  function startWorker(server: ViteDevServer) {
    const override = process.env.AGENTOS_WORKER;
    if (override === "off") {
      server.config.logger.info(`[agentos] AGENTOS_WORKER=off: no harness worker started. Runs wait in "queued" until something claims them.`);
      return;
    }
    // AGENTOS_WORKER replaces the app's worker; an app with no `worker` has not connected an agent yet, so none starts.
    if (!options.worker) return;
    const worker = override || options.worker;
    const address = server.httpServer?.address();
    const port = typeof address === "object" && address ? address.port : server.config.server.port;
    const root = server.config.root;
    const args = workerCommand(root, worker);
    if (!args) {
      server.config.logger.error(`[agentos] The worker ${worker} is TypeScript and needs tsx: npm i -D tsx (or point worker at a .js file). No worker started.`);
      return;
    }
    child = spawn(process.execPath, args, {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, AGENTOS_URL: `http://localhost:${port}${basePath}` },
    });
    child.on("exit", (code, signal) => {
      if (!stopping && signal !== "SIGTERM") server.config.logger.error(`[agentos] harness worker exited (${code ?? signal}). Fix the error above and restart npm run dev.`);
    });
  }

  return {
    name: "agentos",
    configureServer(server) {
      devServer = server;
      const api = options.api;
      if (api && typeof api !== "string") server.middlewares.use((req, res, next) => void api(req, res, next));
      if (typeof api === "string") {
        // The app's own API, from the same module graph as the engine (so both see one engine).
        server.middlewares.use((req, res, next) => {
          server
            .ssrLoadModule(api)
            .then(async (mod: { api?: AppApi }) => {
              if (!mod.api) throw new Error(`${api} must export \`api\`: export const api = appApi({ ... }).`);
              // Its routes record into the engine this dev server serves.
              await load(server);
              if (current) mod.api.attach?.(current.engine);
              return mod.api(req, res, next);
            })
            .catch((err: Error) => {
              // Only API requests see the error; pages keep loading while it is fixed.
              if (!req.url?.startsWith("/api") || res.headersSent) return next();
              res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: `${api} failed: ${err.message} Fix it and save; the dev server reloads it.` }));
            });
        });
      }
      server.middlewares.use((req, res, next) => {
        if (req.url !== basePath && !req.url?.startsWith(`${basePath}/`) && !req.url?.startsWith(`${basePath}?`)) return next();
        load(server)
          .then((handle) => handle(req, res, next))
          .catch((err: Error) => {
            // Answer as the engine, so clients show this error instead of blaming AGENTOS_URL.
            if (res.headersSent) return next(err);
            res.writeHead(500, { "content-type": "application/json", [ENGINE_HEADER]: CONTRACT_VERSION });
            res.end(JSON.stringify({ error: engineOf ? `The engine failed: ${err.message}` : `${engineModule} failed to load: ${err.message} Fix it and save; the dev server reloads it.` }));
          });
      });
      server.httpServer?.once("listening", () => startWorker(server));
      server.httpServer?.once("close", () => {
        stopping = true;
        child?.kill("SIGTERM");
        current?.engine.close();
      });
      process.once("exit", () => {
        stopping = true;
        child?.kill("SIGTERM");
      });
    },
    // After Vite invalidates changed server files, load the engine again right
    // away, so a reload closes the old engine before anyone waits on it.
    async hotUpdate() {
      if (this.environment.name !== "ssr" || !current || !devServer) return;
      await load(devServer).catch(() => undefined);
    },
  };
}
