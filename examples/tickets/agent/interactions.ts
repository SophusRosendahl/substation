/** What wakes the agent, what it reads first, and what it may do. Every export is registered (agent/station.ts). */
import { defineInteraction, defineResolver, parseArtifact } from "@substation-ai/engine";
import { getTicket } from "../server/tickets.js";
import { listFiles } from "../server/workspace.js";
import { commentOnTicket, createFileTool, deleteFileTool, editFileTool, readFileTool, updateTicket } from "./tools.js";

/** The ticket it was woken on, with its comments. */
const ticket = defineResolver({
  name: "ticket",
  resolve: ({ trigger }) => getTicket(parseArtifact(trigger.artifact).id),
});

/** Its files: names and sizes. It reads one with read_file. */
const files = defineResolver({
  name: "files",
  resolve: () => listFiles().map((f) => ({ name: f.name, characters: f.content.length })),
});

const work = [
  'Do the work the ticket asks. Your work goes in Markdown files: "files" lists the ones you have; read one with read_file before you change it.',
  "When you are done, comment on the ticket with what you did in a sentence or two (name the files), then move the ticket to done.",
  "If you cannot do it, say why in a comment and leave the ticket active.",
];
const tools = [updateTicket, commentOnTicket, readFileTool, createFileTool, editFileTool, deleteFileTool];

/** A person gave the agent a ticket: when they created it, or by changing its owner. */
export const ticketAssigned = defineInteraction({
  name: "ticket.assigned",
  trigger: { on: "ticket.assigned", when: (e) => e.meta?.owner === "Agent" },
  context: [ticket, files],
  instructions: ["A person assigned this ticket to you.", ...work].join("\n"),
  tools,
});

/** A comment that tags @agent on any ticket. */
export const ticketMention = defineInteraction({
  name: "ticket.mention",
  trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true },
  context: [ticket, files],
  instructions: [
    'A person tagged you on this ticket. Their request is the newest comment in "ticket" that tags @agent.',
    'If they hand you the ticket ("take this"), take it first: owner "Agent". If it stays theirs, do what the comment asks and reply in a comment; only the owner moves a ticket.',
    ...work,
  ].join("\n"),
  tools,
});
