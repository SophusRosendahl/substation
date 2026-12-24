/**
 * The app's own data: quotes (one flow record each, steps included) as JSON
 * records in SQLite (node:sqlite). Set SUBSTATION_DATA_DIR to change where the
 * files live (CI uses a temp dir).
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Flow, FlowStore } from "@substation-ai/kits";

export const dataDir = path.resolve(process.env.SUBSTATION_DATA_DIR ?? "data");
mkdirSync(dataDir, { recursive: true });
const sql = new DatabaseSync(path.join(dataDir, "app.db"));
sql.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS flows (id TEXT PRIMARY KEY, data TEXT NOT NULL)");

const parse = (row: unknown) => (row ? (JSON.parse((row as { data: string }).data) as Flow) : undefined);
export const flows: FlowStore = {
  get: (id) => parse(sql.prepare("SELECT data FROM flows WHERE id = ?").get(id)),
  list: () => sql.prepare("SELECT data FROM flows ORDER BY rowid DESC").all().map((r) => parse(r)!),
  save: (flow) => void sql.prepare("INSERT INTO flows (id, data) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data").run(flow.id, JSON.stringify(flow)),
};
