import { defineInteraction } from "@agentos/core";
import { proposeEdit, readDocument, replyToThread } from "./actions.js";
import { document, related, thread } from "./resolvers.js";

// Instructions route by intent first, then give the rules that apply to every
// run. When you add an intent, check the actions' descriptions for "always"
// or "never" rules it would break.
export const commentMention = defineInteraction({
  name: "comment.mention",
  trigger: {
    on: "comment.created",
    when: (event) => event.meta?.mentionsAgent === true,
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
