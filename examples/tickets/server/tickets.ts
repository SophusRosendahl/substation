/**
 * The app's data: tickets with their comments, in memory (they start over
 * when the server restarts), and the two changes anyone makes to a ticket.
 * People make them through the API (server/api.ts), the agent through its
 * tools (agent/tools.ts): one schema and one function for both.
 */
import { HttpError } from "@substation-ai/engine";
import { z } from "zod";

export const STATUSES = ["todo", "in_progress", "in_review", "done"] as const;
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
  assignee: string;
  comments: Comment[];
}

const tickets = new Map<string, Ticket>([
  ["t_1", { id: "t_1", title: "Login fails on Safari", description: "Users on Safari 17 get a blank page after signing in.", status: "todo", assignee: "Sam", comments: [] }],
  ["t_2", { id: "t_2", title: "Add CSV export to reports", description: "Finance wants the monthly report as a CSV file.", status: "in_progress", assignee: "Alex", comments: [] }],
  ["t_3", { id: "t_3", title: "Update the onboarding email", description: "The welcome email still links to the old help centre.", status: "todo", assignee: "Sam", comments: [] }],
]);

/** A change to a ticket's status or assignee: what the status menu sends, and what the agent's update_ticket takes. */
export const ticketChange = z.object({ status: z.enum(STATUSES).optional(), assignee: z.string().min(1).max(80).optional() });
export const commentInput = z.object({ body: z.string().min(1).max(4000) });

export const listTickets = () => [...tickets.values()];

export function getTicket(id: string): Ticket {
  const found = tickets.get(id);
  if (!found) throw new HttpError(`No ticket ${id}. List them with GET /api/tickets.`, 404);
  return found;
}

export const changeTicket = (id: string, change: z.infer<typeof ticketChange>): Ticket => Object.assign(getTicket(id), change);

let comments = 0;
export function addComment(id: string, author: string, body: string): Comment {
  const comment = { id: `c_${++comments}`, author, body };
  getTicket(id).comments.push(comment);
  return comment;
}
