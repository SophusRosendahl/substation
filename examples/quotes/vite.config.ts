import { agentos } from "@agentos/engine/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Serves the app's own API (server/api.ts) in dev, from the same module graph as the engine. */
function appApi(): Plugin {
  return {
    name: "app-api",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith("/api/")) return next();
        server.ssrLoadModule("./server/api.ts").then((m) => m.api(req, res, next)).catch(next);
      });
    },
  };
}

// The worker is the contract-review demo's Pi worker (it needs a model key); from the repo root,
// `npm run dev:quotes` uses the test bed's worker instead, with the mocked model when no key is set.
export default defineConfig({
  plugins: [react(), tailwindcss(), appApi(), agentos({ engine: "./agent/engine.ts", worker: "../contract-review/worker.ts" })],
  server: { watch: { ignored: ["**/data/**"] } },
});
