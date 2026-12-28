/**
 * What the agent may do. Each tool is checked by the engine against its policy
 * on every call, and makes its change through the same function a person's
 * change goes through (server/tickets.ts, server/workspace.ts).
 */
import { defineTool, parseArtifact } from "@substation-ai/engine";
import { z } from "zod";
import { addComment, attachFile, changeTicket, detachFile, getTicket, ticketChange } from "../server/tickets.js";
import { createFile, deleteFile, editFile, fileName, readFile } from "../server/workspace.js";

const ticketId = z.string().describe("ticket.id from the context.");

export const updateTicket = defineTool({
  name: "update_ticket",
  description: 'Move a ticket to "done" (or back to "active"), or take it: owner "Agent". Moving a ticket that is not yours waits for a person\'s approval.',
  input: ticketChange.extend({ ticketId }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  label: ({ status, owner }) => [owner && `Assigned to ${owner}`, status && `Moved to ${status}`].filter(Boolean).join(", ") || "No change",
  // A policy is a function: it can read your data. The agent moves its own tickets, asks before
  // it moves someone else's, and gives none away.
  policy: ({ ticketId, status, owner }) => {
    const current = getTicket(ticketId).owner;
    if (owner && owner !== "Agent") return { decision: "deny", reason: `Only people assign tickets to others: tell ${current} in a comment instead.` };
    if (status && current !== "Agent" && owner !== "Agent") return { decision: "propose", reason: `This is ${current}'s ticket, so a person decides.` };
    return { decision: "auto" };
  },
  execute: ({ ticketId, ...change }) => changeTicket(ticketId, change),
});

export const commentOnTicket = defineTool({
  name: "comment_on_ticket",
  description: "Add a comment to the ticket: what you did, in a sentence or two, and what you need from the person.",
  input: z.object({ ticketId, body: z.string().min(1).max(4000) }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  label: () => "Commented",
  policy: "auto",
  execute: ({ ticketId, body }) => addComment(ticketId, "Agent", body),
});

// The workspace: one folder of Markdown files. Reading changes nothing, so it is not logged.
export const readFileTool = defineTool({
  name: "read_file",
  description: "Read one of your files.",
  input: z.object({ name: fileName }),
  target: ({ name }) => `file:${name}`,
  readOnly: true,
  policy: "auto",
  execute: ({ name }) => readFile(name).content,
});

export const createFileTool = defineTool({
  name: "create_file",
  description: "Create a Markdown file with your work. People can open and download it.",
  input: z.object({ name: fileName, content: z.string().max(100_000) }),
  target: ({ name }) => `file:${name}`,
  label: ({ name }) => `Created ${name}`,
  policy: "auto",
  execute: ({ name, content }, { run }) => {
    createFile(name, content);
    // The run is about a ticket: the page lists the file there.
    attachFile(parseArtifact(run.about).id, name);
    return { name };
  },
});

export const editFileTool = defineTool({
  name: "edit_file",
  description: "Change a file: replace one passage (find, exactly as it is in the file, once) with new text.",
  input: z.object({ name: fileName, find: z.string().min(1), replace: z.string() }),
  target: ({ name }) => `file:${name}`,
  label: ({ name }) => `Edited ${name}`,
  policy: "auto",
  execute: ({ name, find, replace }) => ({ name: editFile(name, find, replace).name }),
});

export const deleteFileTool = defineTool({
  name: "delete_file",
  description: "Delete a file.",
  input: z.object({ name: fileName }),
  target: ({ name }) => `file:${name}`,
  label: ({ name }) => `Deleted ${name}`,
  policy: "auto",
  execute: ({ name }) => (deleteFile(name), detachFile(name), { deleted: name }),
});
