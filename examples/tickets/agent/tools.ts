/**
 * What the agent may do to a ticket. Each tool is checked by the engine
 * against its policy on every call, and makes its change through the same
 * function a person's change goes through (server/tickets.ts).
 */
import { defineAction } from "@substation/core";
import { z } from "zod";
import { addComment, changeTicket, ticketChange } from "../server/tickets.js";

const ticketId = z.string().describe("ticket.id from the context.");

export const updateTicket = defineAction({
  name: "update_ticket",
  description: "Move the ticket to another status (todo, in_progress, in_review, done) or assign it. Moving it to done needs a person's approval: send that in a call of its own, and tell them it is waiting.",
  input: ticketChange.extend({ ticketId }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  label: ({ status, assignee }) => [status && `Moved to ${status.replace("_", " ")}`, assignee && `assigned to ${assignee}`].filter(Boolean).join(", ") || "No change",
  // The agent works on tickets without asking. Closing one is a person's call: the engine holds that change as a
  // proposal until someone accepts it on the ticket.
  policy: ({ status }) => (status === "done" ? { decision: "propose", reason: "Closing a ticket needs a person's approval." } : { decision: "auto" }),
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
