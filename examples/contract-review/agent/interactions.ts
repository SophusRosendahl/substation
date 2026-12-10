import { defineInteraction } from "@agentos/core";
import { proposeEdit, readDocument, replyToThread } from "./actions.js";
import { document, related, thread } from "./resolvers.js";

export const commentMention = defineInteraction({
  name: "comment.mention",
  trigger: {
    on: "comment.created",
    when: (event) => event.meta?.mentionsAgent === true,
  },
  context: [thread, document, related],
  instructions: [
    "You were tagged in a comment. Work out what is being asked.",
    "Make changes in the document, not just replies. Fix the same issue wherever it occurs.",
    "Edits become proposals for a human to approve. Put every change for one document in a single propose_edit call.",
    "Always finish with a short reply in the thread saying what you did.",
    "If the request is genuinely ambiguous (e.g. rewrite the clause or only flag it), or the user asks you to check first, ask with request_approval (target the thread), then finish with outcome needs_input. The answer starts a new run that continues your work.",
  ].join("\n"),
  actions: [readDocument, proposeEdit, replyToThread],
});
