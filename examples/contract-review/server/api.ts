/**
 * The app's own API: documents, comments and approval rules. Ordinary app
 * traffic, not mediated by agentos. Human changes are recorded in the engine
 * with `engine.record()`: `comment.created` (how @agent mentions start runs)
 * and `rule.created` / `rule.updated` / `rule.deleted`. Every one carries
 * `meta.target = doc:<docId>`, so a page watching the document sees new
 * threads and rule changes live.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { formatZodError, type Principal } from "@agentos/core";
import { z } from "zod";
import { db } from "../agent/db.js";
import { engine } from "../agent/engine.js";

/** v0 has no auth: one demo user. */
export const user: Principal = { kind: "human", id: "u_demo", name: "Sam (Legal)" };

/** `@agent` as a word of its own: "ops@agent.example.com" is not a mention. The UI uses the same pattern. */
export const MENTION = /(^|\s)@agent\b/i;

const newComment = z.object({
  docId: z.string().min(1),
  threadId: z.string().min(1).optional(),
  body: z.string().trim().min(1),
  anchorBlockId: z.string().min(1).optional(),
  anchorText: z.string().min(1).optional(),
  /** "edit": apply the agent's edits directly where no approval rule says otherwise. A reply takes its thread's mode. */
  mode: z.enum(["suggest", "edit"]).optional(),
});

const newRule = z.object({
  docId: z.string().min(1),
  blockId: z.string().min(1).optional(),
  decision: z.enum(["auto", "propose", "deny"]),
  note: z.string().max(200).default(""),
});

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Reads a JSON body (Content-Type: application/json, so another site cannot post here) and validates it. */
const MAX_BODY = 1_000_000;

async function json<T>(req: IncomingMessage, schema: z.ZodType<T>, shape: string): Promise<T> {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) {
    req.resume();
    throw new HttpError(415, "Send the body as JSON with Content-Type: application/json.");
  }
  // Decode once: a character split across chunks must not become U+FFFD.
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size <= MAX_BODY) chunks.push(chunk as Buffer);
  }
  if (size > MAX_BODY) throw new HttpError(413, `The body is over 1 MB. Send ${shape}.`);
  const raw = Buffer.concat(chunks).toString("utf8");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, `The body is not valid JSON. Send ${shape}.`);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, `${formatZodError(parsed.error)}. Send ${shape}.`);
  return parsed.data;
}

function requireDoc(docId: string) {
  const doc = db.doc(docId);
  if (!doc) throw new HttpError(400, `No document "${docId}". Valid ids: ${db.docs().map((d) => d.id).join(", ")}.`);
  return doc;
}

const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const ROUTES = "GET /api/docs, GET /api/docs/:id, GET /api/docs/:id/comments, POST /api/comments, GET /api/rules, POST /api/rules, DELETE /api/rules/:id";

async function route(req: IncomingMessage, res: ServerResponse, method: string, parts: string[]): Promise<void> {
  if (method === "GET" && parts[1] === "me") return send(res, 200, user);
  if (method === "GET" && parts[1] === "docs" && parts.length === 2) return send(res, 200, db.docs());
  if (method === "GET" && parts[1] === "docs" && parts.length === 3) {
    const doc = db.doc(parts[2]!);
    return doc ? send(res, 200, doc) : send(res, 404, { error: `No document ${parts[2]}. List documents with GET /api/docs.` });
  }
  if (method === "GET" && parts[1] === "docs" && parts[3] === "comments" && parts.length === 4) return send(res, 200, db.comments(parts[2]!));

  if (method === "POST" && parts[1] === "comments" && parts.length === 2) {
    const input = await json(req, newComment, "{ docId, body } plus threadId to reply, or anchorBlockId, anchorText and an optional mode (\"suggest\" or \"edit\") to start a thread on selected text");
    const doc = requireDoc(input.docId);
    if (input.threadId && db.thread(input.threadId)[0]?.docId !== doc.id) {
      throw new HttpError(400, `No thread ${input.threadId} in document ${doc.id}. Omit threadId to start a new thread.`);
    }
    if (input.anchorText && !input.anchorBlockId) throw new HttpError(400, "anchorText needs anchorBlockId: the id of the block the text is in.");
    if (input.anchorBlockId) {
      const block = doc.blocks.find((b) => b.id === input.anchorBlockId);
      if (!block) throw new HttpError(400, `No section ${input.anchorBlockId} in ${doc.title}. Use a block id from GET /api/docs/${doc.id}.`);
      if (input.anchorText && !block.text.includes(input.anchorText)) {
        throw new HttpError(400, `anchorText is not in section ${block.id}. Send the selected text exactly as it appears there.`);
      }
    }
    const id = newId("c");
    const threadId = input.threadId ?? id;
    const mode = input.threadId ? db.thread(input.threadId)[0]!.mode : (input.mode ?? "suggest");
    const comment = db.addComment({ ...input, id, threadId, authorId: user.id, mode });
    await engine.record({
      artifact: `comment:${id}`,
      change: "created",
      actor: user,
      ref: `comment:${id}`,
      meta: { mentionsAgent: MENTION.test(input.body), target: `doc:${doc.id}`, thread: `thread:${threadId}` },
    });
    return send(res, 200, comment);
  }

  if (method === "GET" && parts[1] === "rules" && parts.length === 2) {
    return send(res, 200, db.rules().map((r) => ({ ...r, section: r.blockId ? db.sectionName(r.docId, r.blockId) : null })));
  }
  if (method === "POST" && parts[1] === "rules" && parts.length === 2) {
    const { blockId, ...rest } = await json(req, newRule, '{ docId, blockId?, decision: "auto" | "propose" | "deny", note? }');
    const doc = requireDoc(rest.docId);
    if (blockId && !doc.blocks.some((b) => b.id === blockId)) {
      throw new HttpError(400, `No section ${blockId} in ${doc.title}. Use a block id from GET /api/docs/${doc.id}, or omit blockId for the whole document.`);
    }
    // One rule per scope: a new rule for a document or section replaces the one it has.
    const { rule, replaced } = db.setRule(blockId ? { ...rest, blockId } : rest);
    await engine.record({ artifact: `rule:${rule.id}`, change: replaced ? "updated" : "created", actor: user, meta: { target: `doc:${doc.id}` } });
    return send(res, 200, rule);
  }
  if (method === "DELETE" && parts[1] === "rules" && parts.length === 3) {
    const rule = db.rule(parts[2]!);
    if (!rule) return send(res, 404, { error: `No rule ${parts[2]}. List rules with GET /api/rules.` });
    db.deleteRule(rule.id);
    await engine.record({ artifact: `rule:${rule.id}`, change: "deleted", actor: user, meta: { target: `doc:${rule.docId}` } });
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: `No route ${method} /${parts.join("/")}. Routes: ${ROUTES}.` });
}

export async function api(req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void> {
  let parts: string[];
  try {
    parts = new URL(req.url ?? "/", "http://local").pathname.split("/").filter(Boolean);
  } catch {
    return send(res, 400, { error: "Invalid request URL. Encode ids in paths with encodeURIComponent." });
  }
  try {
    if (parts[0] !== "api") return next ? next() : send(res, 404, { error: `Not found. The app's API is under /api: ${ROUTES}.` });
    await route(req, res, req.method ?? "GET", parts);
  } catch (err) {
    if (res.headersSent) return void res.end();
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    return send(res, 500, { error: (err as Error).message });
  }
}
