/**
 * Crumb & Co.'s own API. People start quotes, comment on steps and sign them off
 * through the workflowSteps kit's doors (`start`, `comment`, `approve`), which
 * store the change and record its event. v0 has no auth: the `x-user` header
 * picks Sam or Lena, so the demo can show a sign-off by each.
 */
import type { IncomingMessage } from "node:http";
import { HttpError, appApi, type Principal } from "@substation-ai/engine";
import { stepCommentInput, type Flow } from "@substation-ai/kits";
import { z } from "zod";
import { blocked, quotes, type PdfVersion } from "../agent/tools.js";
import { flows } from "./db.js";
import { exampleRequest, people } from "./seed.js";
import { quotePdf } from "./pdf.js";

function userOf(req: IncomingMessage): Principal {
  const id = req.headers["x-user"] ?? "u_sam";
  const person = people.find((p) => p.id === id);
  if (!person) throw new HttpError(`No person "${id}". Send x-user as one of: ${people.map((p) => p.id).join(", ")}.`, 401);
  return { kind: "human", id: person.id, name: person.name };
}
/** What a person sends to start a quote: just what the customer wrote. */
const quoteInput = z.object({ request: z.string().trim().min(1, "Type or paste what the customer wrote.").max(50_000) });
/** A quote is called after its party, or after the request's first words until the agent has read it. */
const titleOf = (flow: Flow) => flow.steps[0]!.fields.occasion?.value ?? flow.title;
const opening = (request: string) => {
  const line = /^Subject:\s*(.+)$/im.exec(request)?.[1] ?? request.split("\n")[0]!;
  return line.trim().length > 40 ? `${line.trim().slice(0, 39)}…` : line.trim();
};
const flowOr404 = (id: string) => flows.get(id) ?? fail(`No quote ${id}. List quotes with GET /api/quotes.`);
const fail = (message: string): never => {
  throw new HttpError(message, 404);
};

export const api = appApi({
  "GET /people": () => people,
  "GET /example": () => exampleRequest,
  "GET /quotes": () => flows.list().map((flow) => ({ id: flow.id, title: titleOf(flow), steps: flow.steps.map(({ name, status }) => ({ name, status })) })),
  "POST /quotes": async ({ req, body, station }) => {
    const { request } = await body(quoteInput);
    return quotes.start(station, { title: opening(request), request }, userOf(req));
  },
  "GET /quotes/:id": ({ params }) => {
    const flow = flowOr404(params.id!);
    return { ...flow, title: titleOf(flow), steps: flow.steps.map((s) => ({ ...s, pending: quotes.pending(s, flow), blocked: blocked(s) })) };
  },
  // The quote PDF, version n, rendered from the quote as it is now.
  "GET /quotes/:id/pdf/:n": async ({ params, res }) => {
    const flow = flowOr404(params.id!);
    const versions = (flow.steps.find((s) => s.name === "quote")?.data as { versions?: PdfVersion[] } | undefined)?.versions ?? [];
    const version = versions.find((v) => v.n === Number(params.n)) ?? fail(`No PDF version ${params.n} of this quote. It has ${versions.length}.`);
    res.writeHead(200, { "content-type": "application/pdf" }).end(await quotePdf(flow, version));
  },
  "POST /steps/:id/comments": async ({ req, params, body, station }) => quotes.comment(station, params.id!, (await body(stepCommentInput)).body, userOf(req)),
  "POST /steps/:id/approve": ({ req, params, station }) => {
    const step = flows.list().flatMap((f) => f.steps.map((s) => ({ id: `${f.id}-${s.name}`, s }))).find((x) => x.id === params.id)?.s;
    const why = step && blocked(step);
    if (why) throw new HttpError(why, 409);
    return quotes.approve(station, params.id!, userOf(req));
  },
});
