import { defineResolver, parseArtifact, type LogEvent } from "@agentos/core";
import { db, personName, STATUS_NAMES } from "./db.js";

/** The comment that triggered the run (comment.created events are about `comment:<id>`). */
const triggeringComment = (trigger: LogEvent) => db.comment(parseArtifact(trigger.artifact).id);

/**
 * The comment that triggered the run, the text its thread is about and the
 * whole thread. `request` is what the run must handle: every input comment,
 * oldest first, when several arrived together.
 */
export const thread = defineResolver({
  name: "thread",
  resolve: ({ trigger, inputs }) => {
    const comment = triggeringComment(trigger);
    if (!comment) return null;
    const requests = inputs.map((e) => triggeringComment(e)?.body).filter((b): b is string => !!b);
    const history = db.thread(comment.threadId);
    // Replies carry no anchor of their own: the thread's first comment holds it.
    const root = history[0] ?? comment;
    return {
      threadId: comment.threadId,
      request: requests.join("\n\n"),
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

/** The task comment that triggered the run (task_comment.created events are about `task_comment:<id>`), and its task. */
function triggeringTask(trigger: LogEvent) {
  const ref = parseArtifact(trigger.artifact);
  if (ref.type !== "task_comment") return undefined;
  const comment = db.activityItem(ref.id);
  const task = comment ? db.task(comment.taskId) : undefined;
  return comment && task ? { comment, task } : undefined;
}

/** The task the agent was tagged on: the ticket, the request (every input comment, oldest first), its history and its follow-ups. */
export const task = defineResolver({
  name: "task",
  resolve: ({ trigger, inputs }) => {
    const found = triggeringTask(trigger);
    if (!found) return null;
    const { comment, task: t } = found;
    const requests = inputs.map((e) => triggeringTask(e)?.comment.body).filter((b): b is string => !!b);
    return {
      taskId: t.id,
      title: t.title,
      body: t.body,
      status: t.status,
      assignee: t.assignee ?? null,
      docId: t.docId ?? null,
      request: requests.join("\n\n"),
      requestedBy: comment.authorId,
      activity: db.activity(t.id).map((a) => ({ author: personName(a.authorId), kind: a.kind, body: a.body })),
      followUps: db.tasks().filter((f) => f.parentId === t.id).map((f) => ({ title: f.title, assignee: personName(f.assignee), status: STATUS_NAMES[f.status] })),
    };
  },
});

/** People who can be assigned work, by id. */
export const people = defineResolver({
  name: "people",
  resolve: () => db.people(),
});
