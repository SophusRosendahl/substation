import { defineResolver, parseArtifact, type LogEvent } from "@agentos/core";
import { db } from "./db.js";

/** The comment that triggered the run (comment.created events are about `comment:<id>`). */
const triggeringComment = (trigger: LogEvent) => db.comment(parseArtifact(trigger.artifact).id);

/** The comment that triggered the run, the text its thread is about and the whole thread. */
export const thread = defineResolver({
  name: "thread",
  resolve: ({ trigger }) => {
    const comment = triggeringComment(trigger);
    if (!comment) return null;
    const history = db.thread(comment.threadId);
    // Replies carry no anchor of their own: the thread's first comment holds it.
    const root = history[0] ?? comment;
    return {
      threadId: comment.threadId,
      request: comment.body,
      anchor: { blockId: root.anchorBlockId, text: root.anchorText },
      history: history.map((c) => ({ author: c.authorId, body: c.body })),
    };
  },
});

/** The document the comment sits in: full text with block ids. */
export const document = defineResolver({
  name: "document",
  resolve: ({ trigger }) => {
    const comment = triggeringComment(trigger);
    return comment ? db.doc(comment.docId) ?? null : null;
  },
});

/** Related documents as a list only; the agent opens them with read_document. */
export const related = defineResolver({
  name: "related",
  resolve: ({ trigger }) => {
    const comment = triggeringComment(trigger);
    const doc = comment ? db.doc(comment.docId) : undefined;
    return (doc?.related ?? []).map((id) => ({ id, title: db.doc(id)?.title ?? id }));
  },
});
