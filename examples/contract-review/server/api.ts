/**
 * The app's own API (documents and comments). Ordinary app traffic: not
 * mediated by agentos. Creating a comment records `comment.created` in the
 * engine, which is how @agent mentions start runs.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Principal } from "@agentos/core";
import { z } from "zod";
import { db } from "../agent/db.js";
import { engine } from "../agent/engine.js";

/** v0 has no auth: one demo user. */
export const user: Principal = { kind: "human", id: "u_demo", name: "Sam (Legal)" };

const newComment = z.object({
  docId: z.string().min(1),
  threadId: z.string().optional(),
  body: z.string().min(1),
  anchorBlockId: z.string().optional(),
  anchorText: z.string().optional(),
});

const newRule = z.object({
  docId: z.string().min(1),
  blockId: z.string().min(1).optional(),
  decision: z.enum(["auto", "propose", "deny"]),
  note: z.string().max(200).default(""),
});

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function json(req: IncomingMessage): Promise<unknown> {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

export async function api(req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void> {
  const url = new URL(req.url ?? "/", "http://local");
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] !== "api") return next ? next() : send(res, 404, { error: "Not found" });
  try {
    if (req.method === "GET" && parts[1] === "me") return send(res, 200, user);
    if (req.method === "GET" && parts[1] === "docs" && parts.length === 2) return send(res, 200, db.docs());
    if (req.method === "GET" && parts[1] === "docs" && parts.length === 3) {
      const doc = db.doc(parts[2]!);
      return doc ? send(res, 200, doc) : send(res, 404, { error: `No document ${parts[2]}` });
    }
    if (req.method === "GET" && parts[1] === "docs" && parts[3] === "comments") return send(res, 200, db.comments(parts[2]!));
    if (req.method === "GET" && parts[1] === "rules" && parts.length === 2) {
      return send(res, 200, db.rules().map((r) => ({ ...r, section: r.blockId ? db.sectionName(r.docId, r.blockId) : null })));
    }
    if (req.method === "POST" && parts[1] === "rules" && parts.length === 2) {
      const parsed = newRule.safeParse(await json(req));
      if (!parsed.success) return send(res, 400, { error: parsed.error.message });
      const doc = db.doc(parsed.data.docId);
      if (!doc) return send(res, 400, { error: `No document ${parsed.data.docId}.` });
      if (parsed.data.blockId && !doc.blocks.some((b) => b.id === parsed.data.blockId)) {
        return send(res, 400, { error: `No section ${parsed.data.blockId} in ${doc.title}.` });
      }
      const { blockId, ...rest } = parsed.data;
      return send(res, 200, db.addRule(blockId ? { ...rest, blockId } : rest));
    }
    if (req.method === "DELETE" && parts[1] === "rules" && parts.length === 3) {
      return db.deleteRule(parts[2]!) ? send(res, 200, { ok: true }) : send(res, 404, { error: `No rule ${parts[2]}.` });
    }
    if (req.method === "POST" && parts[1] === "comments") {
      const parsed = newComment.safeParse(await json(req));
      if (!parsed.success) return send(res, 400, { error: parsed.error.message });
      const input = parsed.data;
      const id = `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const threadId = input.threadId ?? id;
      const comment = db.addComment({ ...input, id, threadId, authorId: user.id });
      await engine.record({
        artifact: `comment:${id}`,
        change: "created",
        actor: user,
        ref: `comment:${id}`,
        meta: { mentionsAgent: /@agent\b/i.test(input.body), target: `thread:${threadId}` },
      });
      return send(res, 200, comment);
    }
    return send(res, 404, { error: `No route ${req.method} ${url.pathname}` });
  } catch (err) {
    return send(res, 500, { error: (err as Error).message });
  }
}
