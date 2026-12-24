/** What triggers the agent, what it gets, what it may do. Every export is registered. */
import { defineInteraction } from "@substation-ai/engine";
import { comments, docs } from "./tools.js";

export const commentMention = defineInteraction({
  name: "comment.mention",
  trigger: comments.trigger,
  context: [comments.thread, docs.document, docs.related],
  instructions: comments.instructions,
  tools: [docs.readDocument, docs.proposeEdit, comments.replyToThread],
});
