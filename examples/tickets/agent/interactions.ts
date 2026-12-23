/** What wakes the agent, what it reads first, and what it may do. Every export is registered (agent/os.ts). */
import { defineInteraction, defineResolver, parseArtifact } from "@substation/core";
import { getTicket } from "../server/tickets.js";
import { commentOnTicket, updateTicket } from "./tools.js";

/** What the agent reads: the ticket it was tagged on, with its comments. */
const ticket = defineResolver({
  name: "ticket",
  resolve: ({ trigger }) => getTicket(parseArtifact(trigger.artifact).id),
});

/** A comment that tags @agent on a ticket makes the agent do the ticket's work. */
export const ticketMention = defineInteraction({
  name: "ticket.mention",
  trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true },
  context: [ticket],
  instructions: [
    'A person tagged you on this ticket. Their request is the newest comment in "ticket" that tags @agent.',
    'Take the ticket: move it to in_progress and assign it to "Agent". Do what the comment asks, as far as your tools allow.',
    "Then comment on the ticket with what you did or found, move it to in_review and assign it back to the person who tagged you.",
    "If the comment leaves open something only they can decide, ask them before you act.",
    "If you cannot do what they ask, say so in a comment and hand the ticket back the same way. Closing a ticket (done) waits for a person's approval.",
  ].join("\n"),
  actions: [updateTicket, commentOnTicket],
});
