import { agentos } from "@agentos/engine/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss(), agentos({ engine: "./agent/engine.ts", api: "./server/api.ts", worker: "@agentos/client/pi-worker" })],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  server: { watch: { ignored: ["**/data/**"] } },
});
