import { defineAction, parseArtifact, type ArtifactRef, type PolicyVerdict } from "@agentos/core";
import { z } from "zod";
import { db, newRowId, personName, STATUS_NAMES, taskChange, type CommentMode, type Rule, type RuleDecision } from "./db.js";

const strictness: Record<RuleDecision, number> = { auto: 0, propose: 1, deny: 2 };
const strictest = <T extends { decision: RuleDecision }>(list: T[]): T | undefined =>
  list.reduce<T | undefined>((a, b) => (!a || strictness[b.decision] > strictness[a.decision] ? b : a), undefined);
const label = (rule: Rule) =>
  `${rule.blockId ? db.sectionName(rule.docId, rule.blockId) : "the whole document"} in ${db.doc(rule.docId)?.title ?? rule.docId}${rule.note ? ` ("${rule.note}")` : ""}`;

/**
 * Approval rules for edits, as set on the app's Rules page. The user's rules
 * override the app's default, which is `propose` (a human approves). For each
 * edit the most specific scope with a rule decides: a section rule over the
 * document rule. A scope has one rule; should it hold several (older data),
 * the strictest decides. One verdict covers the whole call, so across its
 * edits the strictest decision wins. The engine evaluates this on every call
 * and again when a proposal is approved (`approving`).
 *
 * `mode` is what the person asked for when they tagged the agent: "edit"
 * applies edits directly where no rule covers them. It sets the default only;
 * a rule always wins.
 */
export function editPolicy(docId: string, finds: string[], approving = false, mode: CommentMode = "suggest"): PolicyVerdict {
  const rules = db.rules().filter((r) => r.docId === docId);
  // A quote that matches no single section is not judged here: propose_edit's
  // check reports it to the agent (or marks the proposal stale on approval).
  const verdicts = finds.flatMap((find) => {
    const block = db.blockOf(docId, find);
    if (!block) return [];
    const section = db.sectionName(docId, block.id);
    const rule = strictest(rules.filter((r) => r.blockId === block.id)) ?? strictest(rules.filter((r) => !r.blockId));
    if (!rule) {
      return mode === "edit"
        ? { decision: "auto" as const, reason: `You asked for a direct edit and no rule covers ${section}, so it applies directly.`, section }
        : { decision: "propose" as const, reason: `No rule covers ${section}, so edits need approval.`, section };
    }
    const effect = { auto: "apply edits directly", propose: "edits need approval", deny: "edits are not allowed" }[rule.decision];
    return { decision: rule.decision, reason: `Rule for ${label(rule)}: ${effect}.`, section };
  });
  const verdict = strictest(verdicts);
  if (!verdict) return { decision: "propose", reason: "No quoted text matches a single section yet." };
  if (verdict.decision !== "deny") return { decision: verdict.decision, reason: verdict.reason };
  const denied = verdicts.filter((v) => v.decision === "deny");
  const reason = [...new Set(denied.map((v) => v.reason))].join(" ");
  if (approving) return { decision: "deny", reason };
  const others = denied.length < verdicts.length
    ? ` You may send the other edits again in a new propose_edit call, without the edits to ${[...new Set(denied.map((v) => v.section))].join(", ")}.`
    : "";
  return { decision: "deny", reason: `${reason} Nothing from this call was applied.${others}` };
}

/** The mode the person chose on the comment that started the run (a reply carries its thread's). */
function requestedMode(about: ArtifactRef): CommentMode {
  const ref = parseArtifact(about);
  return ref.type === "comment" ? (db.comment(ref.id)?.mode ?? "suggest") : "suggest";
}

/** Ids the agent passes back, e.g. a document or thread id: never a title, never a `type:` prefix. */
const plainId = (example: string) =>
  z.string().regex(/^[\w-]+$/, `use the id exactly as the context gives it, e.g. "${example}": not a title, no "type:" prefix`);

export const readDocument = defineAction({
  name: "read_document",
  description: "Read a document's full text, with a stable id per block. Use it to open related documents such as the playbook.",
  input: z.object({ docId: plainId("playbook").describe('document.id or an id from the related list, e.g. "playbook".') }),
  target: ({ docId }) => `doc:${docId}`,
  policy: "auto",
  readOnly: true,
  execute: ({ docId }) => {
    const doc = db.doc(docId);
    if (!doc) throw new Error(`No document "${docId}". Valid ids: ${db.docs().map((d) => d.id).join(", ")}.`);
    return doc;
  },
});

export const proposeEdit = defineAction({
  name: "propose_edit",
  description:
    "Edit a document. Each edit quotes the exact current text to replace: copy it character for character from one section (block). Each quote must occur exactly once, and the edits in one call must not overlap. Fix the same issue everywhere it occurs, in one call. The user's approval rules decide what happens to the whole call: it becomes one proposal a human approves, is applied directly, or is refused; the result says which and why. If it is refused because of some sections, you may send the other edits again without them.",
  input: z.object({
    docId: plainId("contract").describe("document.id from the context."),
    edits: z
      .array(z.object({ find: z.string().min(1), replace: z.string(), rationale: z.string() }))
      .min(1),
  }),
  target: ({ docId }) => `doc:${docId}`,
  label: ({ docId, edits }) => `${edits.length === 1 ? "1 edit" : `${edits.length} edits`} to the ${docId}`,
  policy: ({ docId, edits }, { approvedBy, run }) => editPolicy(docId, edits.map((e) => e.find), Boolean(approvedBy), requestedMode(run.about)),
  check: ({ docId, edits }) => db.checkQuotes(docId, edits),
  execute: ({ docId, edits }) => {
    db.replaceAll(docId, edits);
    return { applied: edits.length };
  },
});

export const replyToThread = defineAction({
  name: "reply_to_thread",
  description:
    "Reply in this run's comment thread: say what you did, or answer the user's question. Do not ask the user questions here (a plain reply never reaches you again); ask with request_approval instead.",
  input: z.object({
    threadId: plainId("c_x1y2").describe('thread.threadId from the context: the bare id, e.g. "c_x1y2", without a "thread:" prefix.'),
    body: z.string().min(1),
  }),
  target: ({ threadId }) => `thread:${threadId}`,
  label: () => "Reply in the thread",
  policy: "auto",
  execute: ({ threadId, body }, { actor, run }) => {
    // Keep the agent to the thread it was asked in.
    const about = parseArtifact(run.about);
    const own = about.type === "comment" ? db.comment(about.id)?.threadId : undefined;
    if (!own) throw new Error(`reply_to_thread only works in runs started by a comment; this run is about ${run.about}.`);
    if (threadId !== own) throw new Error(`You can only reply in this run's own thread. Call it again with threadId "${own}" (thread.threadId from the context).`);
    const id = `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    db.addComment({ id, threadId, docId: db.thread(own)[0]!.docId, authorId: actor.id, body });
    return { commentId: id };
  },
});

/** The task a run was started from (a comment on it), so the agent stays on the ticket it was tagged on. */
function ownTask(about: ArtifactRef): string {
  const ref = parseArtifact(about);
  const taskId = ref.type === "task_comment" ? db.activityItem(ref.id)?.taskId : undefined;
  if (!taskId) throw new Error(`Task actions only work in runs started from a task comment; this run is about ${about}.`);
  return taskId;
}
function requireOwnTask(taskId: string, about: ArtifactRef) {
  const own = ownTask(about);
  if (taskId !== own) throw new Error(`You can only change the task you were tagged on. Call it again with taskId "${own}" (task.taskId from the context).`);
  return own;
}
const knownPerson = (id: string) => {
  if (!db.people().some((p) => p.id === id)) throw new Error(`No person "${id}". Use an id from people in the context: ${db.people().map((p) => p.id).join(", ")}.`);
};

// Task status and assignment are workflow state the person hands over by
// tagging the agent on the ticket, so they apply directly (policy "auto");
// the activity log records every change with the agent as author.
export const updateTask = defineAction({
  name: "update_task",
  description:
    'Update the task you were tagged on: its status and/or who it is assigned to. Set it to in_progress and assign it to "agent" when you start work; when you finish, set in_review (Ready for review) and assign it back to the person who should check your work. Only a person closes a task: you cannot set done. Every change shows in the task\'s activity.',
  input: taskChange.extend({
    taskId: plainId("t_check").describe("task.taskId from the context."),
    assignee: taskChange.shape.assignee.describe('A person\'s id from people, or "agent" for yourself.'),
  }),
  target: ({ taskId }) => `task:${taskId}`,
  label: ({ status, assignee }) =>
    [status && `Moved to ${STATUS_NAMES[status]}`, assignee && `assigned to ${personName(assignee)}`].filter(Boolean).join(", ") || "No change",
  // Closing is the person's call, whatever else the call changes.
  policy: ({ status }) =>
    status === "done"
      ? { decision: "deny", reason: 'Only a person closes a task. Set status "in_review" and assign it to task.requestedBy instead.' }
      : { decision: "auto", reason: "You were tagged on this task, so its status and assignee are yours to update." },
  // The context is from when the run started: a person may have closed the task since.
  check: ({ taskId, status }, { run }) => {
    requireOwnTask(taskId, run.about);
    if (status && db.task(taskId)?.status === "done")
      throw new Error("A person closed this task while you worked, so its status stays Done. Say what you did with comment_on_task instead.");
  },
  execute: ({ taskId, status, assignee }, { actor }) => {
    if (!status && !assignee) throw new Error("Nothing to change: send status, assignee or both.");
    if (assignee && assignee !== "agent") knownPerson(assignee);
    const changed = db.updateTask(taskId, { status, assignee }, actor.id);
    return { changed: changed ?? "nothing: the task already had these values" };
  },
});

export const commentOnTask = defineAction({
  name: "comment_on_task",
  description:
    "Comment on the task you were tagged on: say what you did or found, or answer the question. Do not ask questions here (a plain comment never reaches you again); ask with request_approval instead.",
  input: z.object({
    taskId: plainId("t_check").describe("task.taskId from the context."),
    body: z.string().min(1),
  }),
  target: ({ taskId }) => `task:${taskId}`,
  label: () => "Comment on the task",
  policy: "auto",
  execute: ({ taskId, body }, { actor, run }) => {
    requireOwnTask(taskId, run.about);
    const id = newRowId("tc");
    db.addActivity({ id, taskId, authorId: actor.id, kind: "comment", body });
    return { commentId: id };
  },
});

export const createTask = defineAction({
  name: "create_task",
  description:
    "Create a follow-up of the task you were tagged on and assign it to a person: work only a person can do, such as a decision or a call with the customer. One call per task. The person sees it in their task list.",
  input: z.object({
    parentId: plainId("t_check").describe("task.taskId from the context: the new task is a follow-up of it."),
    title: z.string().min(1).max(120).describe("What to do, as an instruction, e.g. \"Approve the §7 liability cap change\"."),
    body: z.string().describe("Why, and what done looks like."),
    assignee: z.string().describe("A person's id from people."),
  }),
  target: () => "board:tasks",
  label: ({ title, assignee }) => `New task for ${personName(assignee)}: ${title}`,
  policy: "auto",
  execute: ({ parentId, title, body, assignee }, { actor, run }) => {
    requireOwnTask(parentId, run.about);
    knownPerson(assignee);
    const parent = db.task(parentId)!;
    const task = db.addTask({ id: newRowId("t"), title, body, status: "todo", assignee, parentId, createdBy: actor.id, ...(parent.docId ? { docId: parent.docId } : {}) });
    return { taskId: task.id };
  },
});
