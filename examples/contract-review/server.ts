// Production server: `npm run build && npm start`. Run the harness worker separately (npm run worker).
import { createServer } from "node:http";
import { createHandler } from "@agentos/engine";
import sirv from "sirv";
import { engine } from "./agent/engine.js";
import { api } from "./server/api.js";

const agentos = createHandler(engine);
const assets = sirv("dist", { single: true });
createServer((req, res) => agentos(req, res, () => api(req, res, () => assets(req, res)))).listen(Number(process.env.PORT ?? 3000));
