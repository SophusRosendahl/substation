/** What triggers the agent, what it gets, what it may do. Every export is registered. */
import { defineInteraction } from "@substation/core";
import { comments, docs, tasks } from "./actions.js";

export const commentMention = defineInteraction({
  name: "comment.mention",
  trigger: comments.trigger,
  context: [comments.thread, docs.document, docs.related],
  instructions: comments.instructions,
  actions: [docs.readDocument, docs.proposeEdit, comments.replyToThread],
});

export const taskMention = defineInteraction({
  name: "task.mention",
  trigger: tasks.trigger,
  context: [tasks.task, tasks.people],
  instructions: tasks.instructions,
  actions: [docs.readDocument, tasks.updateTask, tasks.commentOnTask, tasks.createTask],
});
