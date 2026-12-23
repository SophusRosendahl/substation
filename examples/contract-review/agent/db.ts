/**
 * The app's own data: documents, comments, approval rules, tasks and their
 * activity, each a JSON record in SQLite (node:sqlite), seeded on first boot.
 * The agent modules in actions.ts read and write it through these stores. Set
 * SUBSTATION_DATA_DIR to change where the files live (replay and CI use a temp copy).
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { newId, type Activity, type CommentStore, type DocumentStore, type EditRule, type Task, type TaskStore, type TextDoc, type ThreadComment } from "@substation/kits";
import { seed, seedRules, seedTasks } from "./seed.js";

/** An approval rule your users set on the Rules page; one per document or section. */
export type Rule = EditRule & { id: string; note: string };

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
const tasks = table<Task>("task");
const activity = table<Activity>("activity");
export const rules = table<Rule>("rule");

if (!docs.all().length) {
  seed.forEach(docs.save);
  seedRules.forEach(rules.save);
  seedTasks.forEach(tasks.save);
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
export const taskStore: TaskStore = { get: tasks.get, list: tasks.all, save: tasks.save, activity: (taskId) => activity.where((a) => a.taskId === taskId), activityItem: activity.get, addActivity: activity.save };

/** Sets the rule for a document or one section of it, replacing the one that scope has. */
export function setRule(rule: Omit<Rule, "id">): { rule: Rule; replaced: boolean } {
  const existing = rules.all().find((r) => r.docId === rule.docId && (r.blockId ?? null) === (rule.blockId ?? null));
  const saved = { ...rule, id: existing?.id ?? newId("rule") };
  rules.save(saved);
  return { rule: saved, replaced: !!existing };
}
