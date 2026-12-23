/**
 * What the agent may do to a ticket. Each tool is checked by the engine
 * against its policy on every call, and makes its change through the same
 * function a person's change goes through (server/tickets.ts).
 */
import { defineAction } from "@agentos/core";
import { z } from "zod";
import { addComment, changeTicket, ticketChange } from "../server/tickets.js";

const ticketId = z.string().describe("ticket.id from the context.");

export const updateTicket = defineAction({
  name: "update_ticket",
  description: "Move the ticket to another status (todo, in_progress, in_review) or assign it. Only a person moves a ticket to done: move it to in_review when your work is ready.",
  input: ticketChange.extend({ ticketId }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  label: ({ status, assignee }) => [status && `Moved to ${status.replace("_", " ")}`, assignee && `assigned to ${assignee}`].filter(Boolean).join(", ") || "No change",
  // The agent works on tickets without asking, but never closes one.
  policy: ({ status }) => (status === "done" ? { decision: "deny", reason: "Only a person closes a ticket: move it to in_review instead." } : { decision: "auto" }),
  execute: ({ ticketId, ...change }) => changeTicket(ticketId, change),
});

export const commentOnTicket = defineAction({
  name: "comment_on_ticket",
  description: "Add a comment to the ticket: what you did, what you found, or what you need from the person.",
  input: z.object({ ticketId, body: z.string().min(1).max(4000) }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  label: () => "Commented",
  policy: "auto",
  execute: ({ ticketId, body }) => addComment(ticketId, "Agent", body),
});
