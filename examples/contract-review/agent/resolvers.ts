import { defineResolver, parseArtifact, type LogEvent } from "@agentos/core";
import { db, personName, STATUS_NAMES } from "./db.js";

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

/** The task comment that triggered the run (task_comment.created events are about `task_comment:<id>`), and its task. */
function triggeringTask(trigger: LogEvent) {
  const ref = parseArtifact(trigger.artifact);
  if (ref.type !== "task_comment") return undefined;
  const comment = db.activityItem(ref.id);
  const task = comment ? db.task(comment.taskId) : undefined;
  return comment && task ? { comment, task } : undefined;
}

/** The task the agent was tagged on: the ticket, the request, its history and its follow-ups. */
export const task = defineResolver({
  name: "task",
  resolve: ({ trigger }) => {
    const found = triggeringTask(trigger);
    if (!found) return null;
    const { comment, task: t } = found;
    return {
      taskId: t.id,
      title: t.title,
      body: t.body,
      status: t.status,
      assignee: t.assignee ?? null,
      docId: t.docId ?? null,
      request: comment.body,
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
