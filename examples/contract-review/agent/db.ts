/**
 * The app's own data layer: documents split into blocks, comments, approval
 * rules, and tasks (tickets) with their activity.
 * SQLite via node:sqlite; seeded on first boot. Set AGENTOS_DATA_DIR to
 * change where the files live (replay and CI use a temp copy).
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { StaleError } from "@agentos/core";
import { z } from "zod";
import { people, seed, seedRules, seedTasks } from "./seed.js";

export interface Block { id: string; text: string }
export interface Doc { id: string; title: string; blocks: Block[]; related: string[] }
export interface Comment {
  id: string;
  threadId: string;
  docId: string;
  authorId: string;
  body: string;
  anchorBlockId?: string;
  anchorText?: string;
  /** How the person wants the agent's edits: as suggestions to approve (default) or applied directly. Rules still win. */
  mode?: CommentMode;
  createdAt?: string;
}

export type CommentMode = "suggest" | "edit";

/**
 * An approval rule, set by the app's users on the Rules page: what happens to
 * the agent's edits in a document, or in one section (block) of it.
 * - auto: apply immediately
 * - propose: a human approves first (the default when no rule matches)
 * - deny: never allowed
 */
export type RuleDecision = "auto" | "propose" | "deny";
export interface Rule {
  id: string;
  docId: string;
  /** A section (block id); absent means the whole document. */
  blockId?: string;
  decision: RuleDecision;
  note: string;
  createdAt?: string;
}

export type TaskStatus = "todo" | "in_progress" | "in_review" | "done";
export const TASK_STATUSES: TaskStatus[] = ["todo", "in_progress", "in_review", "done"];
export const STATUS_NAMES: Record<TaskStatus, string> = { todo: "To do", in_progress: "In progress", in_review: "Ready for review", done: "Done" };

/**
 * A change to a task's status and/or assignee: the one shape for both front
 * doors, the UI's `PATCH /api/tasks/:id` and the agent's `update_task`.
 */
export const taskChange = z.object({
  status: z.enum(TASK_STATUSES as [TaskStatus, ...TaskStatus[]]).optional(),
  assignee: z.string().min(1).optional(),
});
export type TaskChange = z.infer<typeof taskChange>;

/** A ticket. `assignee` is a person's id, "agent", or absent; `parentId` makes it a follow-up of another task. */
export interface Task {
  id: string;
  title: string;
  body: string;
  status: TaskStatus;
  assignee?: string;
  docId?: string;
  parentId?: string;
  createdBy: string;
  createdAt?: string;
}

/** A task's history: comments, and changes such as "moved this to Ready for review". */
export interface Activity {
  id: string;
  taskId: string;
  authorId: string;
  kind: "comment" | "change";
  body: string;
  createdAt?: string;
}

export interface Person { id: string; name: string }

export const dataDir = path.resolve(process.env.AGENTOS_DATA_DIR ?? "data");
mkdirSync(dataDir, { recursive: true });
const sql = new DatabaseSync(path.join(dataDir, "app.db"));
sql.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS docs (id TEXT PRIMARY KEY, title TEXT NOT NULL, related TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS blocks (doc_id TEXT NOT NULL, id TEXT NOT NULL, pos INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (doc_id, id));
  CREATE TABLE IF NOT EXISTS rules (
    id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, block_id TEXT, decision TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, doc_id TEXT NOT NULL, author_id TEXT NOT NULL, body TEXT NOT NULL,
    anchor_block_id TEXT, anchor_text TEXT, created_at TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'suggest'
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, assignee TEXT, doc_id TEXT,
    parent_id TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS activity (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL, author_id TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL
  );
`);
// Data dirs from before comments had a mode.
if (!(sql.prepare("PRAGMA table_info(comments)").all() as { name: string }[]).some((c) => c.name === "mode")) {
  sql.exec("ALTER TABLE comments ADD COLUMN mode TEXT NOT NULL DEFAULT 'suggest'");
}
if (!sql.prepare("SELECT 1 FROM docs LIMIT 1").get()) {
  for (const rule of seedRules) {
    sql.prepare("INSERT INTO rules (id, doc_id, block_id, decision, note, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      rule.id, rule.docId, rule.blockId ?? null, rule.decision, rule.note, new Date().toISOString(),
    );
  }
  for (const doc of seed) {
    sql.prepare("INSERT INTO docs (id, title, related) VALUES (?, ?, ?)").run(doc.id, doc.title, JSON.stringify(doc.related));
    doc.blocks.forEach((b, i) => sql.prepare("INSERT INTO blocks (doc_id, id, pos, text) VALUES (?, ?, ?, ?)").run(doc.id, b.id, i, b.text));
  }
}

// Seeded separately, so data dirs from before tasks get them too.
if (!sql.prepare("SELECT 1 FROM tasks LIMIT 1").get()) {
  for (const t of seedTasks) {
    sql.prepare("INSERT INTO tasks (id, title, body, status, assignee, doc_id, parent_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      t.id, t.title, t.body, t.status, t.assignee ?? null, t.docId ?? null, t.parentId ?? null, t.createdBy, new Date().toISOString(),
    );
  }
}

type Row = Record<string, any>;
const toComment = (r: Row): Comment => ({
  id: r.id,
  threadId: r.thread_id,
  docId: r.doc_id,
  authorId: r.author_id,
  body: r.body,
  ...(r.anchor_block_id ? { anchorBlockId: r.anchor_block_id } : {}),
  ...(r.anchor_text ? { anchorText: r.anchor_text } : {}),
  mode: r.mode === "edit" ? "edit" : "suggest",
  createdAt: r.created_at,
});

const toRule = (r: Row): Rule => ({
  id: r.id,
  docId: r.doc_id,
  ...(r.block_id ? { blockId: r.block_id } : {}),
  decision: r.decision,
  note: r.note,
  createdAt: r.created_at,
});

const toTask = (r: Row): Task => ({
  id: r.id,
  title: r.title,
  body: r.body,
  status: r.status,
  ...(r.assignee ? { assignee: r.assignee } : {}),
  ...(r.doc_id ? { docId: r.doc_id } : {}),
  ...(r.parent_id ? { parentId: r.parent_id } : {}),
  createdBy: r.created_by,
  createdAt: r.created_at,
});
const toActivity = (r: Row): Activity => ({ id: r.id, taskId: r.task_id, authorId: r.author_id, kind: r.kind, body: r.body, createdAt: r.created_at });

/** "Sam (Legal)", "Agent", or the id itself. */
export const personName = (id: string | undefined) => (id === "agent" ? "Agent" : people.find((p) => p.id === id)?.name ?? id ?? "nobody");

const blocksOf = (docId: string): Block[] =>
  (sql.prepare("SELECT id, text FROM blocks WHERE doc_id = ? ORDER BY pos").all(docId) as Row[]).map((b) => ({ id: b.id, text: b.text }));

/** One edit of `propose_edit`: an exact quote of the current text and its replacement. */
export interface Edit { find: string; replace: string }

/** Where an edit lands in the document as it is now. */
interface Placement { edit: number; block: Block; start: number; end: number; replace: string }

/** Ignores the differences models most often get wrong when quoting: curly quotes, dashes, spacing. */
const loose = (s: string) =>
  s.replace(/[\u2018\u2019\u201B\u2032]/g, "'").replace(/[\u201C\u201D\u201F\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim();
const short = (s: string, n = 80) => JSON.stringify(s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Resolves every edit against the document as it is now, never against the
 * result of an earlier edit, so each edit lands exactly where its quote is.
 * Returns where each edit applies, or every problem found (numbered), with
 * enough detail for the agent to fix all of them in one go.
 */
function place(docId: string, edits: Edit[]): { placements: Placement[]; problems: string[] } {
  const blocks = blocksOf(docId);
  const where = (b: Block) => `${db.sectionName(docId, b.id)} (${b.id})`;
  const placements: Placement[] = [];
  const problems: string[] = [];
  edits.forEach(({ find, replace }, i) => {
    const n = `Edit ${i + 1} of ${edits.length}`;
    if (find === replace) return problems.push(`${n}: replace is the same as find, so it changes nothing. Drop it or change the replacement.`);
    const hits = blocks.flatMap((block) => {
      const found: Placement[] = [];
      for (let at = block.text.indexOf(find); at >= 0; at = block.text.indexOf(find, at + 1)) {
        found.push({ edit: i, block, start: at, end: at + find.length, replace });
      }
      return found;
    });
    if (hits.length === 1) return placements.push(hits[0]!);
    if (hits.length > 1) {
      const sections = [...new Set(hits.map((h) => where(h.block)))].join(", ");
      return problems.push(`${n}: ${short(find)} occurs ${hits.length} times (in ${sections}). Quote a longer passage so it is unique.`);
    }
    const target = loose(find);
    if (!blocks.some((b) => loose(b.text).includes(target)) && loose(blocks.map((b) => b.text).join(" ")).includes(target)) {
      return problems.push(`${n}: ${short(find)} spans two sections. A quote must lie within one section; split it into one edit per section.`);
    }
    problems.push(`${n}: ${short(find)} is not in doc:${docId}.${closest(blocks, find, where)} Quote the current text exactly, character for character.`);
  });
  // Every edit is resolved against the same text, so no two may touch the same characters.
  let reach: Placement | undefined; // in the current block, the edit that reaches furthest so far
  for (const p of [...placements].sort((a, b) => a.block.id.localeCompare(b.block.id) || a.start - b.start)) {
    if (reach?.block === p.block && p.start < reach.end) {
      const [a, b] = [reach.edit, p.edit].sort((x, y) => x - y).map((x) => x + 1);
      const same = edits[reach.edit]!.find === edits[p.edit]!.find;
      problems.push(`Edits ${a} and ${b} ${same ? "quote the same text" : "overlap"} in ${where(p.block)}; merge them into one edit.`);
    }
    if (reach?.block !== p.block || p.end > reach.end) reach = p;
  }
  return { placements, problems };
}

/** The document text that best matches a quote that was not found: the longest matching start, then where it differs. */
function closest(blocks: Block[], find: string, where: (b: Block) => string): string {
  const hint = blocks.some((b) => loose(b.text).includes(loose(find))) ? " It differs only in quote marks, dashes or spacing." : "";
  let lo = 0;
  let hi = find.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (blocks.some((b) => b.text.includes(find.slice(0, mid)))) lo = mid;
    else hi = mid - 1;
  }
  if (lo < 10) return hint;
  const prefix = find.slice(0, lo);
  const block = blocks.find((b) => b.text.includes(prefix))!;
  const at = block.text.indexOf(prefix);
  const text = block.text.slice(at, at + Math.max(find.length, lo + 20));
  const tail = prefix.length > 30 ? prefix.slice(-30).replace(/^\S*\s/, "…") : prefix;
  return ` Closest text, in ${where(block)}: ${short(text, 160)}; yours differs after ${short(tail)}.${hint}`;
}

/** A new row id such as "t_lx3k9a2f". */
export const newRowId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const db = {
  docs: () => (sql.prepare("SELECT id, title FROM docs ORDER BY rowid").all() as Row[]).map((r) => ({ id: r.id as string, title: r.title as string })),
  doc: (id: string): Doc | undefined => {
    const r = sql.prepare("SELECT * FROM docs WHERE id = ?").get(id) as Row | undefined;
    return r ? { id: r.id, title: r.title, related: JSON.parse(r.related), blocks: blocksOf(id) } : undefined;
  },
  comment: (id: string) => {
    const r = sql.prepare("SELECT * FROM comments WHERE id = ?").get(id) as Row | undefined;
    return r ? toComment(r) : undefined;
  },
  thread: (threadId: string) =>
    (sql.prepare("SELECT * FROM comments WHERE thread_id = ? ORDER BY created_at, rowid").all(threadId) as Row[]).map(toComment),
  comments: (docId: string) =>
    (sql.prepare("SELECT * FROM comments WHERE doc_id = ? ORDER BY created_at, rowid").all(docId) as Row[]).map(toComment),
  addComment: (c: Comment) => {
    sql.prepare(
      "INSERT INTO comments (id, thread_id, doc_id, author_id, body, anchor_block_id, anchor_text, created_at, mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(c.id, c.threadId, c.docId, c.authorId, c.body, c.anchorBlockId ?? null, c.anchorText ?? null, c.createdAt ?? new Date().toISOString(), c.mode ?? "suggest");
    return c;
  },
  rules: () => (sql.prepare("SELECT * FROM rules ORDER BY created_at, rowid").all() as Row[]).map(toRule),
  rule: (id: string): Rule | undefined => {
    const r = sql.prepare("SELECT * FROM rules WHERE id = ?").get(id) as Row | undefined;
    return r ? toRule(r) : undefined;
  },
  /**
   * One rule per scope (a document, or one section of it): setting a rule for
   * a scope that already has one replaces it, keeping its id.
   */
  setRule: (rule: Omit<Rule, "id" | "createdAt">): { rule: Rule; replaced: boolean } => {
    const existing = sql.prepare("SELECT * FROM rules WHERE doc_id = ? AND block_id IS ? ORDER BY created_at, rowid").get(rule.docId, rule.blockId ?? null) as Row | undefined;
    if (existing) {
      sql.prepare("UPDATE rules SET decision = ?, note = ? WHERE id = ?").run(rule.decision, rule.note, existing.id);
      // Older data may hold several rules for one scope: keep only this one.
      sql.prepare("DELETE FROM rules WHERE doc_id = ? AND block_id IS ? AND id <> ?").run(rule.docId, rule.blockId ?? null, existing.id);
      return { rule: { ...toRule(existing), decision: rule.decision, note: rule.note }, replaced: true };
    }
    const id = `rule_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = new Date().toISOString();
    sql.prepare("INSERT INTO rules (id, doc_id, block_id, decision, note, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      id, rule.docId, rule.blockId ?? null, rule.decision, rule.note, createdAt,
    );
    return { rule: { ...rule, id, createdAt }, replaced: false };
  },
  people: (): Person[] => people,
  tasks: () => (sql.prepare("SELECT * FROM tasks ORDER BY created_at, rowid").all() as Row[]).map(toTask),
  task: (id: string): Task | undefined => {
    const r = sql.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Row | undefined;
    return r ? toTask(r) : undefined;
  },
  addTask: (t: Omit<Task, "createdAt">): Task => {
    const createdAt = new Date().toISOString();
    sql.prepare("INSERT INTO tasks (id, title, body, status, assignee, doc_id, parent_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      t.id, t.title, t.body, t.status, t.assignee ?? null, t.docId ?? null, t.parentId ?? null, t.createdBy, createdAt,
    );
    return { ...t, createdAt };
  },
  /**
   * Changes a task's status and/or assignee, and records what changed in its
   * activity as `by`. Returns the change as a sentence, or null if nothing changed.
   */
  updateTask: (id: string, change: TaskChange, by: string): string | null => {
    const task = db.task(id);
    if (!task) return null;
    const parts: string[] = [];
    if (change.status && change.status !== task.status) parts.push(`moved this to ${STATUS_NAMES[change.status]}`);
    if (change.assignee && change.assignee !== task.assignee) parts.push(`assigned it to ${personName(change.assignee)}`);
    if (!parts.length) return null;
    sql.prepare("UPDATE tasks SET status = ?, assignee = ? WHERE id = ?").run(change.status ?? task.status, change.assignee ?? task.assignee ?? null, id);
    const body = parts.join(" and ");
    db.addActivity({ id: newRowId("a"), taskId: id, authorId: by, kind: "change", body });
    return body;
  },
  activity: (taskId: string) =>
    (sql.prepare("SELECT * FROM activity WHERE task_id = ? ORDER BY created_at, rowid").all(taskId) as Row[]).map(toActivity),
  activityItem: (id: string): Activity | undefined => {
    const r = sql.prepare("SELECT * FROM activity WHERE id = ?").get(id) as Row | undefined;
    return r ? toActivity(r) : undefined;
  },
  addActivity: (a: Omit<Activity, "createdAt">): Activity => {
    const createdAt = new Date().toISOString();
    sql.prepare("INSERT INTO activity (id, task_id, author_id, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(a.id, a.taskId, a.authorId, a.kind, a.body, createdAt);
    return { ...a, createdAt };
  },
  deleteRule: (id: string) => sql.prepare("DELETE FROM rules WHERE id = ?").run(id).changes > 0,
  /** A readable name for a section: "§7 Limitation of Liability", or the block's lead-in. */
  sectionName: (docId: string, blockId: string): string => {
    const r = sql.prepare("SELECT text FROM blocks WHERE doc_id = ? AND id = ?").get(docId, blockId) as Row | undefined;
    if (!r) return blockId;
    const numbered = /^(\d+)\.\s+([^.]+)\./.exec(r.text);
    return numbered ? `§${numbered[1]} ${numbered[2]}` : (/^([^.]{1,60})\./.exec(r.text)?.[1] ?? blockId);
  },
  /** The block that contains `find` in a doc, if exactly one does. */
  blockOf: (docId: string, find: string): Block | undefined => {
    const hits = blocksOf(docId).filter((b) => b.text.includes(find));
    return hits.length === 1 ? hits[0] : undefined;
  },
  /**
   * Throws StaleError unless every edit can be applied: each quote occurs
   * exactly once, no two edits overlap, and each edit changes something.
   * Reports every problem at once.
   */
  checkQuotes: (docId: string, edits: Edit[]) => {
    if (!db.doc(docId)) throw new StaleError(`No document ${docId}. Valid ids: ${db.docs().map((d) => d.id).join(", ")}.`);
    const { problems } = place(docId, edits);
    if (problems.length) throw new StaleError(problems.join(" "));
  },
  /**
   * Applies all edits in one transaction. Every quote is located in the text
   * as it was before any of these edits, so a replacement can never be
   * matched by a later edit.
   */
  replaceAll: (docId: string, edits: Edit[]) => {
    const { placements, problems } = place(docId, edits);
    if (problems.length) throw new StaleError(`The document changed since these edits were made. ${problems.join(" ")}`);
    sql.exec("BEGIN");
    try {
      for (const block of new Set(placements.map((p) => p.block))) {
        let text = block.text;
        // From the last edit to the first, so earlier offsets stay valid.
        for (const p of placements.filter((x) => x.block === block).sort((a, b) => b.start - a.start)) {
          text = text.slice(0, p.start) + p.replace + text.slice(p.end);
        }
        sql.prepare("UPDATE blocks SET text = ? WHERE doc_id = ? AND id = ?").run(text, docId, block.id);
      }
      sql.exec("COMMIT");
    } catch (err) {
      sql.exec("ROLLBACK");
      throw err;
    }
  },
};
