/**
 * How Substation serves an app in development: a Vite plugin that mounts the
 * engine's HTTP handler (under /substation) and the app's API in Vite's dev
 * server. Internal to `station.serve()`; apps use `new Substation()`.
 */
import type { Plugin } from "vite";
import { CONTRACT_VERSION, ENGINE_HEADER } from "@substation-ai/core";
import type { AppApi, ServerApp } from "./app.js";
import type { Engine } from "./engine.js";
import { createHandler, type HandlerOptions, type NodeHandler } from "./http.js";

export interface MountOptions {
  /** Substation's current engine: `add()` and `tools()` replace it while the server runs. */
  engine: () => Engine;
  /** The app's API: made with appApi, or the server it already has. */
  api?: AppApi | ServerApp;
  /** Who is calling the engine, and the worker's token (see `createHandler`). */
  access: Pick<HandlerOptions, "identify" | "token">;
}

const BASE = "/substation";

export function mount({ engine, api, access }: MountOptions): Plugin {
  // One handler per engine.
  let current: { engine: Engine; handle: NodeHandler } | undefined;
  const handler = () => {
    const now = engine();
    if (current?.engine !== now) current = { engine: now, handle: createHandler(now, access) };
    return current.handle;
  };
  return {
    name: "substation",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url !== BASE && !req.url?.startsWith(`${BASE}/`) && !req.url?.startsWith(`${BASE}?`)) return next();
        Promise.resolve()
          .then(() => handler()(req, res, next))
          .catch((err: Error) => {
            // Answer as the engine, so clients show this error instead of blaming SUBSTATION_URL.
            if (res.headersSent) return next(err);
            res.writeHead(500, { "content-type": "application/json", [ENGINE_HEADER]: CONTRACT_VERSION });
            res.end(JSON.stringify({ error: `The engine failed: ${err.message}` }));
          });
      });
      // After the engine: an app's body parser (express.json()) would read the engine's requests first.
      if (api) server.middlewares.use((req, res, next) => void api(req, res, next));
    },
  };
}
