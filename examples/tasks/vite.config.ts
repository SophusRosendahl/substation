import { agentos } from "@agentos/engine/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // agentos serves the app's API (server/api.ts) in dev.
  plugins: [react(), agentos({ api: "./server/api.ts" })],
  server: { watch: { ignored: ["**/data/**"] } },
});
