/**
 * The app's data: tickets with their comments, in `data/tickets.json` (delete the
 * `data` folder to start over), and the changes anyone makes to them. People make them
 * through the API (server/api.ts), the agent through its tools (agent/tools.ts):
 * one schema and one function for both. Only people delete a ticket: the agent
 * has no tool for it.
 */
import { HttpError } from "@substation-ai/engine";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

/** Who can own a ticket: the people, and the agent. */
export const OWNERS = ["Sam", "Alex", "Agent"] as const;
export const STATUSES = ["active", "done"] as const;
export interface Comment {
  id: string;
  author: string;
  body: string;
}
export interface Ticket {
  id: string;
  title: string;
  description: string;
  status: (typeof STATUSES)[number];
  owner: (typeof OWNERS)[number];
  comments: Comment[];
  /** The files the agent wrote for it (server/workspace.ts), by name. */
  files: string[];
}

const file = path.resolve(process.env.SUBSTATION_DATA_DIR ?? "data", "tickets.json");
const saved = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { ids: number; tickets: Ticket[] }) : undefined;
const tickets = new Map(saved?.tickets.map((t) => [t.id, t]));
let ids = saved?.ids ?? 0;
function save(): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ids, tickets: [...tickets.values()] }, null, 2));
}

export const ticketInput = z.object({
  title: z.string().trim().min(1, "Give the ticket a title.").max(120),
  description: z.string().max(4000).default(""),
  owner: z.enum(OWNERS).default("Sam"),
});
/** A change to a ticket's status or owner: what the page sends, and what the agent's update_ticket takes. */
export const ticketChange = z.object({ status: z.enum(STATUSES).optional(), owner: z.enum(OWNERS).optional() });
export const commentInput = z.object({ body: z.string().trim().min(1).max(4000) });

export function createTicket(input: z.input<typeof ticketInput>): Ticket {
  const ticket: Ticket = { id: `t_${++ids}`, ...ticketInput.parse(input), status: "active", comments: [], files: [] };
  tickets.set(ticket.id, ticket);
  save();
  return ticket;
}

export const listTickets = () => [...tickets.values()];

export function getTicket(id: string): Ticket {
  const found = tickets.get(id);
  if (!found) throw new HttpError(`No ticket ${id}. List them with GET /api/tickets.`, 404);
  return found;
}

export function changeTicket(id: string, change: z.infer<typeof ticketChange>): Ticket {
  const ticket = Object.assign(getTicket(id), change);
  save();
  return ticket;
}

/** Lists a file on the ticket it was written for. */
export function attachFile(id: string, name: string): void {
  getTicket(id).files.push(name);
  save();
}

/** Takes a deleted file off every ticket. */
export function detachFile(name: string): void {
  for (const ticket of tickets.values()) ticket.files = ticket.files.filter((f) => f !== name);
  save();
}

export function deleteTicket(id: string): void {
  getTicket(id);
  tickets.delete(id);
  save();
}

export function addComment(id: string, author: string, body: string): Comment {
  const comment = { id: `c_${++ids}`, author, body };
  getTicket(id).comments.push(comment);
  save();
  return comment;
}

if (!saved) {
  createTicket({ title: "Summarise the customer feedback", description: "Read feedback.md and write the top three themes, with a quote each, in summary.md.", owner: "Sam" });
  createTicket({ title: "Write the release notes for v2.4", description: "What shipped: CSV export for reports, faster search, and the Safari login fix. Keep it short and friendly.", owner: "Alex" });
  createTicket({ title: "Draft the welcome email", description: "A short email for new users: what to do first, and where the help centre is.", owner: "Sam" });
}
