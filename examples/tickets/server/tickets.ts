/**
 * The app's data: tickets with their comments, in memory (they start over when
 * the server restarts), and the changes anyone makes to them. People make them
 * through the API (server/api.ts), the agent through its tools (agent/tools.ts):
 * one schema and one function for both. Only people delete a ticket: the agent
 * has no tool for it.
 */
import { HttpError } from "@substation-ai/engine";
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
}

const tickets = new Map<string, Ticket>();
let ids = 0;
let commentIds = 0;

export const ticketInput = z.object({
  title: z.string().trim().min(1, "Give the ticket a title.").max(120),
  description: z.string().max(4000).default(""),
  owner: z.enum(OWNERS).default("Sam"),
});
/** A change to a ticket's status or owner: what the page sends, and what the agent's update_ticket takes. */
export const ticketChange = z.object({ status: z.enum(STATUSES).optional(), owner: z.enum(OWNERS).optional() });
export const commentInput = z.object({ body: z.string().trim().min(1).max(4000) });

export function createTicket(input: z.input<typeof ticketInput>): Ticket {
  const ticket: Ticket = { id: `t_${++ids}`, ...ticketInput.parse(input), status: "active", comments: [] };
  tickets.set(ticket.id, ticket);
  return ticket;
}

export const listTickets = () => [...tickets.values()];

export function getTicket(id: string): Ticket {
  const found = tickets.get(id);
  if (!found) throw new HttpError(`No ticket ${id}. List them with GET /api/tickets.`, 404);
  return found;
}

export const changeTicket = (id: string, change: z.infer<typeof ticketChange>): Ticket => Object.assign(getTicket(id), change);

export function deleteTicket(id: string): void {
  getTicket(id);
  tickets.delete(id);
}

export function addComment(id: string, author: string, body: string): Comment {
  const comment = { id: `c_${++commentIds}`, author, body };
  getTicket(id).comments.push(comment);
  return comment;
}

createTicket({ title: "Summarise the customer feedback", description: "Read feedback.md and write the top three themes, with a quote each, in summary.md.", owner: "Sam" });
createTicket({ title: "Write the release notes for v2.4", description: "What shipped: CSV export for reports, faster search, and the Safari login fix. Keep it short and friendly.", owner: "Alex" });
createTicket({ title: "Draft the welcome email", description: "A short email for new users: what to do first, and where the help centre is.", owner: "Sam" });
