import { defineInteraction, isArtifactRef, type LogEvent } from "@agentos/core";
import { commentOnTask, createTask, proposeEdit, readDocument, replyToThread, updateTask } from "./actions.js";
import { document, people, related, task, thread } from "./resolvers.js";

/** An artifact ref the app put in the event's meta, e.g. the comment's thread. */
function metaRef(event: LogEvent, key: string) {
  const ref = event.meta?.[key];
  return isArtifactRef(ref) ? ref : undefined;
}

// Instructions route by intent first, then give the rules that apply to every
// run. When you add an intent, check the actions' descriptions for "always"
// or "never" rules it would break.
export const commentMention = defineInteraction({
  name: "comment.mention",
  trigger: {
    on: "comment.created",
    when: (event) => event.meta?.mentionsAgent === true,
    // Mentions in one thread that arrive before the agent starts are answered together; a thread runs one at a time.
    group: (event) => metaRef(event, "thread"),
  },
  context: [thread, document, related],
  instructions: [
    "You were tagged in a comment (thread.request, about the text in thread.anchor). Work out what is being asked, then do one of these:",
    "- A question only (e.g. \"is this clause standard?\"): answer it with reply_to_thread. Do not edit the document.",
    "- A change: edit with propose_edit. Fix the same issue wherever it occurs, and put every change to one document in a single call. The user's approval rules decide whether the edits are proposed for approval, applied directly or refused; the result says which. Then reply with reply_to_thread saying what actually happened: for a proposal, say you made a suggestion and ask them to review it; for edits applied directly, say what changed.",
    "- Genuinely ambiguous (e.g. rewrite the clause or only flag it?), or the user asks you to check first: ask with request_approval, leaving out target so the question shows in this thread. Ask one question at a time, then finish with outcome needs_input; the answer starts a new run that continues your work. Do not also reply: the question is your reply.",
    "Ask or reply, never both.",
  ].join("\n"),
  actions: [readDocument, proposeEdit, replyToThread],
});

export const taskMention = defineInteraction({
  name: "task.mention",
  trigger: {
    on: "task_comment.created",
    when: (event) => event.meta?.mentionsAgent === true,
    // One ticket at a time: requests on a ticket that arrive while the agent works on it wait, then go together.
    group: (event) => metaRef(event, "target"),
  },
  context: [task, people],
  instructions: [
    "You were tagged in a comment on a task (task.request; the ticket is task.title and task.body, its history task.activity). Work out what is being asked, then do one of these:",
    "- Work you can do yourself, such as checking a document (task.docId; open it with read_document): first update_task to in_progress, assigned to \"agent\". Do the work. Then update_task to in_review (Ready for review), assigned back to task.requestedBy, so a person checks it, and say what you found with comment_on_task.",
    "- Work only a person can do, or you are asked to hand out or assign work: create one follow-up per piece with create_task, each assigned to the right person in people (task.requestedBy unless the work belongs to someone else, e.g. money questions to Finance). Then update_task to in_review, assigned to task.requestedBy, so they check the split, and say what you created and for whom with comment_on_task.",
    "- A question only: answer it with comment_on_task. Change nothing.",
    "- Genuinely ambiguous: ask with request_approval, leaving out target so the question shows under the comment, then finish with outcome needs_input. Do not also comment.",
    "Never set a task to done: only a person closes it. You cannot edit documents from a task: say what should change in your comment instead.",
  ].join("\n"),
  actions: [readDocument, updateTask, commentOnTask, createTask],
});
