import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { api } from "./server/api";

export default defineConfig({
  // Serves the page and the app's own server together.
  plugins: [react(), { name: "api", configureServer: (vite) => void vite.middlewares.use(api) }],
  server: { port: Number(process.env.PORT) || 5173, strictPort: true },
});
