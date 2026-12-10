/** Wiring: the engine with this app's interactions, storing its log next to the app data. */
import path from "node:path";
import { createEngine, sqliteStorage } from "@agentos/engine";
import { dataDir } from "./db.js";
import { commentMention } from "./interactions.js";

export const interactions = [commentMention];
export const engine = createEngine({ interactions, storage: sqliteStorage(path.join(dataDir, "agentos.db")) });
