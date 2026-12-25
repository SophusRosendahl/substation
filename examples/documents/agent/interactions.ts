/** What triggers the agent, what it gets, what it may do. Every export is registered. */
import { defineInteraction } from "@substation-ai/engine";
import { otherComments } from "./resolvers.js";
import { comments, docs } from "./tools.js";

export const commentMention = defineInteraction({
  name: "comment.mention",
  trigger: comments.trigger,
  context: [comments.thread, docs.document, otherComments],
  instructions: [
    comments.instructions,
    "other_comments lists the document's other comments, oldest first, with the passage (quote) each is about. When asked to act on another comment (e.g. \"implement the first comment\"), edit the passage it quotes as that comment asks.",
  ].join("\n"),
  tools: [docs.readDocument, docs.proposeEdit, comments.replyToThread],
});
