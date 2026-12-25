/**
 * The app's own API, under /api: what the page calls. Each change a person
 * makes is recorded in the event log here (`ticket:t_1` + `assigned`), which is
 * what wakes the agent: a ticket given to the agent, or a comment that tags
 * @agent. Nothing else here knows about the agent.
 */
import { appApi, mentionsAgent } from "@substation-ai/engine";
import { addComment, changeTicket, commentInput, createTicket, deleteTicket, getTicket, listTickets, OWNERS, ticketChange, ticketInput } from "./tickets.js";
import { listFiles, readFile } from "./workspace.js";

/** v0 has no sign-in: everyone is Sam. */
export const user = { kind: "human", id: "u_sam", name: "Sam" } as const;

export const api = appApi({
  "GET /owners": () => OWNERS,
  "GET /tickets": () => listTickets(),
  "GET /tickets/:id": ({ params }) => getTicket(params.id!),
  // A new ticket is assigned to its owner.
  "POST /tickets": async ({ body, station }) => {
    const ticket = createTicket(await body(ticketInput));
    await station.record({ artifact: `ticket:${ticket.id}`, change: "assigned", actor: user, meta: { owner: ticket.owner } });
    return ticket;
  },
  "PATCH /tickets/:id": async ({ params, body, station }) => {
    const change = await body(ticketChange);
    const ticket = changeTicket(params.id!, change);
    await station.record({ artifact: `ticket:${ticket.id}`, change: change.owner ? "assigned" : "updated", actor: user, meta: { owner: ticket.owner } });
    return ticket;
  },
  // Only people delete tickets: the agent has no tool for it.
  "DELETE /tickets/:id": async ({ params, station }) => {
    deleteTicket(params.id!);
    await station.record({ artifact: `ticket:${params.id}`, change: "deleted", actor: user });
    return { ok: true };
  },
  "POST /tickets/:id/comments": async ({ params, body, station }) => {
    const comment = addComment(params.id!, user.name, (await body(commentInput)).body);
    await station.record({ artifact: `ticket:${params.id}`, change: "commented", actor: user, ref: comment.id, ...(mentionsAgent(comment.body) ? { meta: { mentionsAgent: true } } : {}) });
    return comment;
  },
  // The agent's files: people see and download them; only the agent writes them.
  "GET /files": () => listFiles(),
  "GET /files/:name": ({ params }) => readFile(params.name!),
});
