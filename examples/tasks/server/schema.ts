/** A ticket and the changes people make to it, shared by the API and the React app. */
import { z } from "zod";

export const STATUSES = ["todo", "in_progress", "in_review", "done"] as const;
export type Comment = { id: string; author: string; body: string };
export type Ticket = { id: string; title: string; description: string; status: (typeof STATUSES)[number]; assignee: string; comments: Comment[] };

/** A change to a ticket's status or assignee. */
export const ticketChange = z.object({ status: z.enum(STATUSES).optional(), assignee: z.string().min(1).optional() });
