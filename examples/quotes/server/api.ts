/**
 * The app's own API. People start quotes, comment on steps and sign them off
 * through the workflowSteps kit's doors (`start`, `comment`, `approve`), which
 * store the change and record its event. v0 has no auth: the `x-user` header
 * picks Sam or Lena, so the demo can show a sign-off by each.
 */
import type { IncomingMessage } from "node:http";
import type { Principal } from "@agentos/core";
import { appApi, HttpError } from "@agentos/engine";
import { flowInput, stepCommentInput } from "@agentos/kits";
import { quotes, type PdfVersion } from "../agent/actions.js";
import { flows } from "../agent/db.js";
import { engine } from "../agent/engine.js";
import { catalogue, exampleRequest, people, pricing } from "../agent/seed.js";
import { quotePdf } from "./pdf.js";

function userOf(req: IncomingMessage): Principal {
  const id = req.headers["x-user"] ?? "u_sam";
  const person = people.find((p) => p.id === id);
  if (!person) throw new HttpError(`No person "${id}". Send x-user as one of: ${people.map((p) => p.id).join(", ")}.`, 401);
  return { kind: "human", id: person.id, name: person.name };
}
const flowOr404 = (id: string) => flows.get(id) ?? fail(`No quote ${id}. List quotes with GET /api/quotes.`);
const fail = (message: string): never => {
  throw new HttpError(message, 404);
};

export const api = appApi({
  "GET /people": () => people,
  "GET /catalogue": () => ({ products: catalogue, pricing }),
  "GET /example": () => exampleRequest,
  "GET /quotes": () => flows.list().map(({ id, title, steps }) => ({ id, title, steps: steps.map(({ name, status }) => ({ name, status })) })),
  "POST /quotes": async ({ req, body }) => quotes.start(engine, await body(flowInput), userOf(req)),
  "GET /quotes/:id": ({ params }) => {
    const flow = flowOr404(params.id!);
    return { ...flow, steps: flow.steps.map((s) => ({ ...s, pending: quotes.pending(s, flow) })) };
  },
  // The quote PDF, version n, rendered from the quote as it is now.
  "GET /quotes/:id/pdf/:n": async ({ params, res }) => {
    const flow = flowOr404(params.id!);
    const versions = (flow.steps.find((s) => s.name === "pdf")?.data as { versions?: PdfVersion[] } | undefined)?.versions ?? [];
    const version = versions.find((v) => v.n === Number(params.n)) ?? fail(`No PDF version ${params.n} of this quote. It has ${versions.length}.`);
    res.writeHead(200, { "content-type": "application/pdf" }).end(await quotePdf(flow, version));
  },
  "POST /steps/:id/comments": async ({ req, params, body }) => quotes.comment(engine, params.id!, (await body(stepCommentInput)).body, userOf(req)),
  "POST /steps/:id/approve": ({ req, params }) => quotes.approve(engine, params.id!, userOf(req)),
});
