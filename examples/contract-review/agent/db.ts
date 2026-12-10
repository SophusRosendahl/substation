/**
 * The app's own data layer: documents split into blocks, and comments.
 * SQLite via node:sqlite; seeded on first boot. Set AGENTOS_DATA_DIR to
 * change where the files live (replay and CI use a temp copy).
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { StaleError } from "@agentos/core";
import { seed, seedRules } from "./seed.js";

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
  createdAt?: string;
}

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
    anchor_block_id TEXT, anchor_text TEXT, created_at TEXT NOT NULL
  );
`);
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

type Row = Record<string, any>;
const toComment = (r: Row): Comment => ({
  id: r.id,
  threadId: r.thread_id,
  docId: r.doc_id,
  authorId: r.author_id,
  body: r.body,
  ...(r.anchor_block_id ? { anchorBlockId: r.anchor_block_id } : {}),
  ...(r.anchor_text ? { anchorText: r.anchor_text } : {}),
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

/** Blocks of a doc that contain `find`; edits must match exactly one place. */
function matches(docId: string, find: string): Block[] {
  return (sql.prepare("SELECT id, text FROM blocks WHERE doc_id = ? ORDER BY pos").all(docId) as Row[])
    .filter((b) => b.text.split(find).length > 1)
    .map((b) => ({ id: b.id, text: b.text }));
}

export const db = {
  docs: () => (sql.prepare("SELECT id, title FROM docs ORDER BY rowid").all() as Row[]).map((r) => ({ id: r.id as string, title: r.title as string })),
  doc: (id: string): Doc | undefined => {
    const r = sql.prepare("SELECT * FROM docs WHERE id = ?").get(id) as Row | undefined;
    if (!r) return undefined;
    const blocks = sql.prepare("SELECT id, text FROM blocks WHERE doc_id = ? ORDER BY pos").all(id) as Row[];
    return { id: r.id, title: r.title, related: JSON.parse(r.related), blocks: blocks.map((b) => ({ id: b.id, text: b.text })) };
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
      "INSERT INTO comments (id, thread_id, doc_id, author_id, body, anchor_block_id, anchor_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(c.id, c.threadId, c.docId, c.authorId, c.body, c.anchorBlockId ?? null, c.anchorText ?? null, c.createdAt ?? new Date().toISOString());
    return c;
  },
  rules: () => (sql.prepare("SELECT * FROM rules ORDER BY created_at, rowid").all() as Row[]).map(toRule),
  addRule: (rule: Omit<Rule, "id" | "createdAt">): Rule => {
    const id = `rule_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = new Date().toISOString();
    sql.prepare("INSERT INTO rules (id, doc_id, block_id, decision, note, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      id, rule.docId, rule.blockId ?? null, rule.decision, rule.note, createdAt,
    );
    return { ...rule, id, createdAt };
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
    const hits = matches(docId, find);
    return hits.length === 1 ? hits[0] : undefined;
  },
  /** Throws StaleError unless every quote occurs exactly once in the doc. */
  checkQuotes: (docId: string, finds: string[]) => {
    if (!db.doc(docId)) throw new StaleError(`No document ${docId}. Use an id from the context or from read_document.`);
    for (const find of finds) {
      const hits = matches(docId, find);
      const count = hits.reduce((n, b) => n + b.text.split(find).length - 1, 0);
      if (count === 0) throw new StaleError(`Quoted text not found in doc:${docId}: "${find.slice(0, 80)}". Quote the current text exactly.`);
      if (count > 1) throw new StaleError(`Quoted text occurs ${count} times in doc:${docId}: "${find.slice(0, 80)}". Quote a longer passage so it is unique.`);
    }
  },
  /** Applies all replacements in one transaction; call checkQuotes first. */
  replaceAll: (docId: string, edits: { find: string; replace: string }[]) => {
    sql.exec("BEGIN");
    try {
      for (const { find, replace } of edits) {
        const [block] = matches(docId, find);
        if (!block) throw new StaleError(`Quoted text not found in doc:${docId}. The document changed; the proposal is stale.`);
        sql.prepare("UPDATE blocks SET text = ? WHERE doc_id = ? AND id = ?").run(block.text.replace(find, () => replace), docId, block.id);
      }
      sql.exec("COMMIT");
    } catch (err) {
      sql.exec("ROLLBACK");
      throw err;
    }
  },
};
