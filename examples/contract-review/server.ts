// Production server: `npm run build && npm start`. Run the harness worker separately, pointing it at the
// engine's mount path: `AGENTOS_URL=http://localhost:3000/agentos npm run worker`.
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { createHandler } from "@agentos/engine";
import sirv from "sirv";
import { engine } from "./agent/engine.js";
import { api } from "./server/api.js";

const dist = path.join(import.meta.dirname, "dist");
if (!existsSync(path.join(dist, "index.html"))) {
  console.error(`No web build in ${dist}. Run npm run build first (or npm run dev for development).`);
  process.exit(1);
}
const port = Number(process.env.PORT ?? 3000);
const agentos = createHandler(engine);
const assets = sirv(dist, { single: true });
createServer((req, res) => agentos(req, res, () => api(req, res, () => assets(req, res)))).listen(port, () => {
  console.log(`contract-review on http://localhost:${port}; start the worker with AGENTOS_URL=http://localhost:${port}/agentos npm run worker`);
});
