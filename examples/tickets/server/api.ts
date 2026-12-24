/**
 * The app's own API, under /api: what the page calls. Nothing here knows
 * about the agent. The page records each save in the event log itself, with
 * useAgentic (src/TicketPage.tsx).
 */
import { appApi } from "@substation-ai/engine";
import { addComment, changeTicket, commentInput, getTicket, listTickets, ticketChange } from "./tickets.js";

/** v0 has no sign-in: everyone is Sam. */
export const user = { kind: "human", id: "u_sam", name: "Sam" } as const;

export const api = appApi({
  "GET /tickets": () => listTickets(),
  "GET /tickets/:id": ({ params }) => getTicket(params.id!),
  "PATCH /tickets/:id": async ({ params, body }) => changeTicket(params.id!, await body(ticketChange)),
  "POST /tickets/:id/comments": async ({ params, body }) => addComment(params.id!, user.name, (await body(commentInput)).body),
});
