import { defineResolver } from "@agentos/core";
import { db } from "./db.js";

/** The comment that triggered the run, its anchor and the whole thread. */
export const thread = defineResolver({
  name: "thread",
  resolve: ({ trigger }) => {
    const comment = db.comment(trigger.artifact.split(":")[1] ?? "");
    if (!comment) return null;
    return {
      threadId: comment.threadId,
      request: comment.body,
      anchor: { blockId: comment.anchorBlockId, text: comment.anchorText },
      history: db.thread(comment.threadId).map((c) => ({ author: c.authorId, body: c.body })),
    };
  },
});

/** The document the comment sits in: full text with block ids. */
export const document = defineResolver({
  name: "document",
  resolve: ({ trigger }) => {
    const comment = db.comment(trigger.artifact.split(":")[1] ?? "");
    return comment ? db.doc(comment.docId) ?? null : null;
  },
});

/** Related documents as a list only; the agent opens them with read_document. */
export const related = defineResolver({
  name: "related",
  resolve: ({ trigger }) => {
    const comment = db.comment(trigger.artifact.split(":")[1] ?? "");
    const doc = comment ? db.doc(comment.docId) : undefined;
    return (doc?.related ?? []).map((id) => ({ id, title: db.doc(id)?.title ?? id }));
  },
});
