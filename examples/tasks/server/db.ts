/** The app's data: tickets with their comments, in one JSON file (AGENTOS_DATA_DIR, default data/). */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { z } from "zod";
import type { Comment, Ticket, ticketChange } from "./schema.js";

const file = path.join(path.resolve(process.env.AGENTOS_DATA_DIR ?? "data"), "tickets.json");
const seed: Ticket[] = [
  { id: "t_1", title: "Login fails on Safari", description: "Users on Safari 17 get a blank page after signing in.", status: "todo", assignee: "Sam", comments: [] },
  { id: "t_2", title: "Add CSV export to reports", description: "Finance wants the monthly report as CSV.", status: "in_progress", assignee: "Alex", comments: [] },
];
const load = (): Ticket[] => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : structuredClone(seed));
const save = (all: Ticket[]) => (mkdirSync(path.dirname(file), { recursive: true }), writeFileSync(file, JSON.stringify(all, null, 2)));

export const tickets = {
  list: load,
  get: (id: string) => load().find((t) => t.id === id),
  change(id: string, change: z.infer<typeof ticketChange>): Ticket | undefined {
    const all = load();
    const ticket = all.find((t) => t.id === id);
    if (ticket) Object.assign(ticket, change), save(all);
    return ticket;
  },
  comment(id: string, author: string, body: string): Comment | undefined {
    const all = load();
    const ticket = all.find((t) => t.id === id);
    if (!ticket) return undefined;
    const comment = { id: `c_${Date.now().toString(36)}`, author, body };
    ticket.comments.push(comment);
    save(all);
    return comment;
  },
};
