/** Wiring: the engine with this app's interactions, storing its log next to the app data. */
import path from "node:path";
import { createEngine, sqliteStorage } from "@agentos/engine";
import { dataDir } from "./db.js";
import * as defined from "./interactions.js";

/** Every interaction exported from interactions.ts: export one there and it is registered. */
export const interactions = Object.values(defined);
export const engine = createEngine({ interactions, storage: sqliteStorage(path.join(dataDir, "agentos.db")) });
