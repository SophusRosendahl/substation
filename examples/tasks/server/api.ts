/** The app's own API. */
import { appApi, HttpError } from "@agentos/engine";
import { z } from "zod";
import { tickets } from "./db.js";
import { ticketChange } from "./schema.js";

const found = <T>(value: T | undefined, id: string) => value ?? (() => { throw new HttpError(`No ticket ${id}. List tickets with GET /api/tickets.`, 404); })();

export const api = appApi({
  "GET /tickets": () => tickets.list(),
  "GET /tickets/:id": ({ params }) => found(tickets.get(params.id!), params.id!),
  "PATCH /tickets/:id": async ({ params, body }) => found(tickets.change(params.id!, await body(ticketChange)), params.id!),
  "POST /tickets/:id/comments": async ({ params, body }) => found(tickets.comment(params.id!, "Sam", (await body(z.object({ body: z.string().min(1) }))).body), params.id!),
});
