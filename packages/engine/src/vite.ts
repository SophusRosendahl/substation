/**
 * Vite plugin: mounts the engine's HTTP handlers in the dev server and starts
 * the harness worker as a child process, so `npm run dev` is one command.
 *
 *   // vite.config.ts
 *   plugins: [agentos({ engine: "./agent/engine.ts", worker: "./harness/worker.ts" })]
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin, ViteDevServer } from "vite";
import type { Engine } from "./engine.js";
import { createHandler, type NodeHandler } from "./http.js";

export interface AgentosViteOptions {
  /** Module (relative to the Vite root) that exports `engine`, created with createEngine(). */
  engine: string;
  /** Harness worker script (TypeScript is fine), started with tsx. Omit to start no worker. */
  worker?: string;
  /** Mount path. Default `/agentos`. */
  basePath?: string;
}

export function agentos(options: AgentosViteOptions): Plugin {
  const basePath = options.basePath ?? "/agentos";
  let child: ChildProcess | undefined;
  const handlers = new WeakMap<Engine, NodeHandler>();

  async function handlerFor(server: ViteDevServer): Promise<NodeHandler> {
    const mod = (await server.ssrLoadModule(options.engine)) as { engine?: Engine };
    if (!mod.engine) {
      throw new Error(`${options.engine} must export \`engine\`: export const engine = createEngine({ interactions, storage }).`);
    }
    let handler = handlers.get(mod.engine);
    if (!handler) {
      handler = createHandler(mod.engine, { basePath });
      handlers.set(mod.engine, handler);
    }
    return handler;
  }

  function startWorker(server: ViteDevServer) {
    if (!options.worker) return;
    const address = server.httpServer?.address();
    const port = typeof address === "object" && address ? address.port : server.config.server.port;
    const root = server.config.root;
    const tsx = createRequire(path.join(root, "package.json")).resolve("tsx");
    child = spawn(process.execPath, ["--import", tsx, path.resolve(root, options.worker)], {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, AGENTOS_URL: `http://localhost:${port}${basePath}` },
    });
    child.on("exit", (code, signal) => {
      if (signal !== "SIGTERM") server.config.logger.error(`[agentos] harness worker exited (${code ?? signal}). Fix the error above and restart npm run dev.`);
    });
  }

  return {
    name: "agentos",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith(basePath)) return next();
        handlerFor(server)
          .then((handle) => handle(req, res, next))
          .catch(next);
      });
      server.httpServer?.once("listening", () => startWorker(server));
      server.httpServer?.once("close", () => child?.kill("SIGTERM"));
      process.once("exit", () => child?.kill("SIGTERM"));
    },
  };
}
