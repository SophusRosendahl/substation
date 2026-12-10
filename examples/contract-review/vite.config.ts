import { agentos } from "@agentos/engine/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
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

export default defineConfig({
  plugins: [react(), tailwindcss(), appApi(), agentos({ engine: "./agent/engine.ts", worker: "./harness/worker.ts" })],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  server: { watch: { ignored: ["**/data/**"] } },
});
