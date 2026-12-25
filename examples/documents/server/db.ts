/**
 * The app's own data: the document and its comments, each a JSON
 * record in SQLite (node:sqlite), seeded on first boot. The agent's modules
 * in agent/tools.ts read and write it through these stores. Set
 * SUBSTATION_DATA_DIR to change where the files live (tests use a temp copy).
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type CommentStore, type DocumentStore, type TextDoc, type ThreadComment } from "@substation-ai/kits";
import { seed } from "./seed.js";

export const dataDir = path.resolve(process.env.SUBSTATION_DATA_DIR ?? "data");
mkdirSync(dataDir, { recursive: true });
const sql = new DatabaseSync(path.join(dataDir, "app.db"));
sql.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (kind, id))");

/** One kind of record, in the order they were added. */
function table<T extends { id: string }>(kind: string) {
  const all = () => (sql.prepare("SELECT data FROM records WHERE kind = ? ORDER BY rowid").all(kind) as { data: string }[]).map((r) => JSON.parse(r.data) as T);
  return {
    all,
    where: (keep: (row: T) => boolean) => all().filter(keep),
    get: (id: string) => {
      const row = sql.prepare("SELECT data FROM records WHERE kind = ? AND id = ?").get(kind, id) as { data: string } | undefined;
      return row ? (JSON.parse(row.data) as T) : undefined;
    },
    save: (row: T) => void sql.prepare("INSERT INTO records (kind, id, data) VALUES (?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET data = excluded.data").run(kind, row.id, JSON.stringify(row)),
    remove: (id: string) => sql.prepare("DELETE FROM records WHERE kind = ? AND id = ?").run(kind, id).changes > 0,
  };
}

const docs = table<TextDoc>("doc");
const comments = table<ThreadComment>("comment");

if (!docs.all().length) {
  seed.forEach(docs.save);
}

export const documents: DocumentStore = {
  get: docs.get,
  list: () => docs.all().map(({ id, title }) => ({ id, title })),
  saveBlocks: (docId, changed) => {
    const doc = docs.get(docId)!;
    docs.save({ ...doc, blocks: doc.blocks.map((b) => changed.find((c) => c.id === b.id) ?? b) });
  },
};
export const threads: CommentStore & { ofDoc(docId: string): ThreadComment[] } = {
  get: comments.get,
  thread: (threadId) => comments.where((c) => c.threadId === threadId),
  add: comments.save,
  ofDoc: (docId) => comments.where((c) => c.docId === docId),
};
