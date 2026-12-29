/**
 * Crumb & Co.'s own API. A person starts quotes, comments on steps and signs them off
 * through the workflowSteps kit's doors (`start`, `comment`, `approve`), which
 * store the change and record its event. v0 has no auth: every request is yours.
 */
import { HttpError, appApi, type Principal } from "@substation-ai/engine";
import { stepCommentInput, type Flow } from "@substation-ai/kits";
import { z } from "zod";
import { blocked, quotes, type PdfVersion } from "../agent/tools.js";
import { flows } from "./db.js";
import { menu, you } from "./seed.js";
import { quotePdf } from "./pdf.js";

const person: Principal = { kind: "human", ...you };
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
  "GET /menu": () => menu,
  "GET /quotes": () => flows.list().map((flow) => ({ id: flow.id, title: titleOf(flow), steps: flow.steps.map(({ name, status }) => ({ name, status })) })),
  "POST /quotes": async ({ body, station }) => {
    const { request } = await body(quoteInput);
    return quotes.start(station, { title: opening(request), request }, person);
  },
  "GET /quotes/:id": ({ params }) => {
    const flow = flowOr404(params.id!);
    return { ...flow, title: titleOf(flow), steps: flow.steps.map((s) => ({ ...s, blocked: blocked(s) })) };
  },
  // The quote PDF, version n, rendered from the quote as it is now.
  "GET /quotes/:id/pdf/:n": async ({ params, res }) => {
    const flow = flowOr404(params.id!);
    const versions = (flow.steps.find((s) => s.name === "quote")?.data as { versions?: PdfVersion[] } | undefined)?.versions ?? [];
    const version = versions.find((v) => v.n === Number(params.n)) ?? fail(`No PDF version ${params.n} of this quote. It has ${versions.length}.`);
    res.writeHead(200, { "content-type": "application/pdf" }).end(await quotePdf(flow, version));
  },
  // Every comment on a step is to the agent, which asked or handed in the step: nobody has to tag it.
  "POST /steps/:id/comments": async ({ params, body, station }) => quotes.comment(station, params.id!, (await body(stepCommentInput)).body, person, { toAgent: true }),
  "POST /steps/:id/approve": ({ params, station }) => {
    const step = flows.list().flatMap((f) => f.steps.map((s) => ({ id: `${f.id}-${s.name}`, s }))).find((x) => x.id === params.id)?.s;
    const why = step && blocked(step);
    if (why) throw new HttpError(why, 409);
    return quotes.approve(station, params.id!, person);
  },
});
