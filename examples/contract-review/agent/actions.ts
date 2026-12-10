import { defineAction } from "@agentos/core";
import { z } from "zod";
import { db } from "./db.js";

export const readDocument = defineAction({
  name: "read_document",
  description: "Read a document's full text, with a stable id per block. Use it to open related documents such as the playbook.",
  input: z.object({ docId: z.string() }),
  target: ({ docId }) => `doc:${docId}`,
  policy: "auto",
  execute: ({ docId }) => db.doc(docId) ?? { error: `No document ${docId}. Use an id from the related list.` },
});

export const proposeEdit = defineAction({
  name: "propose_edit",
  description:
    "Propose edits to a document. Each edit quotes the exact current text to replace (copy it character for character; it must occur exactly once). All edits in one call become one proposal that a human approves. Fix the same issue everywhere it occurs, in one call.",
  input: z.object({
    docId: z.string(),
    edits: z
      .array(z.object({ find: z.string().min(1), replace: z.string(), rationale: z.string() }))
      .min(1),
  }),
  target: ({ docId }) => `doc:${docId}`,
  policy: "propose",
  check: ({ docId, edits }) => db.checkQuotes(docId, edits.map((e) => e.find)),
  execute: ({ docId, edits }) => {
    db.replaceAll(docId, edits);
    return { applied: edits.length };
  },
});

export const replyToThread = defineAction({
  name: "reply_to_thread",
  description: "Reply in the comment thread. Always end a run with a short reply saying what you did, or ask a clarifying question.",
  input: z.object({ threadId: z.string(), body: z.string().min(1) }),
  target: ({ threadId }) => `thread:${threadId}`,
  policy: "auto",
  execute: ({ threadId, body }, { actor }) => {
    const first = db.thread(threadId)[0];
    if (!first) throw new Error(`No thread ${threadId}. Use thread.threadId from the context.`);
    const id = `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    db.addComment({ id, threadId, docId: first.docId, authorId: actor.id, body });
    return { commentId: id };
  },
});
