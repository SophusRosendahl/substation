import { agentos } from "@agentos/engine/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The worker needs a model key in .env; `npm run dev:quotes` from the repo root uses the test bed's worker instead,
// with the mocked model when no key is set.
export default defineConfig({
  plugins: [react(), tailwindcss(), agentos({ engine: "./agent/engine.ts", api: "./server/api.ts", worker: "@agentos/client/pi-worker" })],
  server: { watch: { ignored: ["**/data/**"] } },
});
