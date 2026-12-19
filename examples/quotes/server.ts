// Production server: `npm run build && npm start`; run the worker next to it with `npm run worker`.
import path from "node:path";
import { serveApp } from "@agentos/engine";
import { engine } from "./agent/engine.js";
import { api } from "./server/api.js";

serveApp({ engine, api, dist: path.join(import.meta.dirname, "dist") });
