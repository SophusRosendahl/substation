/**
 * Vite plugin: mounts the engine's HTTP handlers in the dev server and starts
 * the harness worker as a child process, so `npm run dev` is one command.
 *
 *   // vite.config.ts
 *   plugins: [agentos({ engine: "./agent/engine.ts", api: "./server/api.ts", worker: "@agentos/client/pi-worker" })]
 *
 * Editing a file the engine module imports (agent/*.ts) re-runs it and creates
 * a new engine. The plugin then closes the old one: its live streams end (the
 * browser reconnects to the new engine) and pending claims return (the worker
 * claims again), so nothing keeps running on stale code.
 *
 * Set AGENTOS_WORKER=off to start no worker, e.g. to drive runs by hand over
 * HTTP (claim, call tools, finish) while developing a harness, or to a path
 * (from the Vite root) to start that worker instead of `worker`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { CONTRACT_VERSION, ENGINE_HEADER } from "@agentos/core";
import type { Plugin, ViteDevServer } from "vite";
import type { Engine } from "./engine.js";
import { createHandler, type NodeHandler } from "./http.js";

export interface AgentosViteOptions {
  /** Module (relative to the Vite root) that exports `engine`, created with createEngine(). */
  engine: string;
  /** Module (relative to the Vite root) that exports `api`, the app's own API made with appApi(); served under its prefix. */
  api?: string;
  /**
   * Harness worker, started with node: a script relative to the Vite root (TypeScript runs through tsx), or a
   * package's worker such as `@agentos/client/pi-worker`. Omit, or set AGENTOS_WORKER=off, to start no worker.
   */
  worker?: string;
  /** Mount path. Default `/agentos`. */
  basePath?: string;
}

export function agentos(options: AgentosViteOptions): Plugin {
  const basePath = options.basePath ?? "/agentos";
  let child: ChildProcess | undefined;
  let current: { engine: Engine; handler: NodeHandler } | undefined;
  let devServer: ViteDevServer | undefined;
  let stopping = false;

  async function load(server: ViteDevServer): Promise<NodeHandler> {
    const mod = (await server.ssrLoadModule(options.engine)) as { engine?: Engine };
    if (!mod.engine) {
      throw new Error(`${options.engine} must export \`engine\`: export const engine = createEngine({ interactions, storage }).`);
    }
    if (current?.engine !== mod.engine) {
      const previous = current?.engine;
      current = { engine: mod.engine, handler: createHandler(mod.engine, { basePath }) };
      previous?.close();
    }
    return current.handler;
  }

  function workerCommand(root: string, worker: string): string[] | undefined {
    let file = path.resolve(root, worker);
    // A package's worker, e.g. @agentos/client/pi-worker, resolved from the app.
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
    const worker = override || options.worker;
    if (!worker) return;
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
      if (api) {
        // The app's own API, from the same module graph as the engine (so both see one engine).
        server.middlewares.use((req, res, next) => {
          server
            .ssrLoadModule(api)
            .then((mod: { api?: (req: unknown, res: unknown, next: () => void) => Promise<void> }) => {
              if (!mod.api) throw new Error(`${api} must export \`api\`: export const api = appApi({ ... }).`);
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
        if (!req.url?.startsWith(basePath)) return next();
        load(server)
          .then((handle) => handle(req, res, next))
          .catch((err: Error) => {
            // Answer as the engine, so clients show this error instead of blaming AGENTOS_URL.
            if (res.headersSent) return next(err);
            res.writeHead(500, { "content-type": "application/json", [ENGINE_HEADER]: CONTRACT_VERSION });
            res.end(JSON.stringify({ error: `${options.engine} failed to load: ${err.message} Fix it and save; the dev server reloads it.` }));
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
