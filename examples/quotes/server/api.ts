/**
 * The app's own API. People start quotes, comment on steps and sign them off
 * through the workflowSteps kit's doors (`start`, `comment`, `approve`), which
 * store the change and record its event. v0 has no auth: the `x-user` header
 * picks Sam or Lena, so the demo can show a sign-off by each.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { formatZodError, type Principal } from "@agentos/core";
import { flowInput, RequestError, stepCommentInput } from "@agentos/kits";
import { z } from "zod";
import { quotes, type PdfVersion } from "../agent/actions.js";
import { flows } from "../agent/db.js";
import { engine } from "../agent/engine.js";
import { catalogue, exampleRequest, people, pricing } from "../agent/seed.js";
import { quotePdf } from "./pdf.js";

function userOf(req: IncomingMessage): Principal {
  const id = req.headers["x-user"] ?? "u_sam";
  const person = people.find((p) => p.id === id) ?? fail(`No person "${id}". Send x-user as one of: ${people.map((p) => p.id).join(", ")}.`, 401);
  return { kind: "human", id: person.id, name: person.name };
}

/** Reads a JSON body (Content-Type: application/json, so another site cannot post here) and validates it. */
async function json<T>(req: IncomingMessage, schema: z.ZodType<T>, shape: string): Promise<T> {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) fail("Send the body as JSON with Content-Type: application/json.", 415);
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
    if (chunks.reduce((n, c) => n + c.length, 0) > 1_000_000) fail(`The body is over 1 MB. Send ${shape}.`, 413);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    fail(`The body is not valid JSON. Send ${shape}.`);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) fail(`${formatZodError(parsed.error)}. Send ${shape}.`);
  return parsed.data;
}
function fail(message: string, status = 400): never {
  throw new RequestError(message, status);
}
const flowOr404 = (id: string) => flows.get(id) ?? fail(`No quote ${id}. List quotes with GET /api/quotes.`, 404);

type Route = [method: string, path: RegExp, handle: (req: IncomingMessage, id: string) => unknown];
const routes: Route[] = [
  ["GET", /^people$/, () => people],
  ["GET", /^catalogue$/, () => ({ products: catalogue, pricing })],
  ["GET", /^example$/, () => exampleRequest],
  ["GET", /^quotes$/, () => flows.list().map(({ id, title, steps }) => ({ id, title, steps: steps.map(({ name, status }) => ({ name, status })) }))],
  ["POST", /^quotes$/, async (req) => quotes.start(engine, await json(req, flowInput, "{ title, request: { text, files: [{ name, text }] } }"), userOf(req))],
  ["GET", /^quotes\/([^/]+)$/, (_, id) => {
    const flow = flowOr404(id);
    return { ...flow, steps: flow.steps.map((s) => ({ ...s, pending: quotes.pending(s, flow) })) };
  }],
  ["POST", /^steps\/([^/]+)\/comments$/, async (req, id) => quotes.comment(engine, id, (await json(req, stepCommentInput, "{ body }")).body, userOf(req))],
  ["POST", /^steps\/([^/]+)\/approve$/, async (req, id) => quotes.approve(engine, id, userOf(req))],
];
const ROUTES = [...routes.map(([method, path]) => `${method} /api/${path.source.slice(1, -1).replaceAll("([^/]+)", ":id").replaceAll("\\/", "/")}`), "GET /api/quotes/:id/pdf/:n"].join(", ");

export async function api(req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void> {
  const send = (status: number, body: unknown) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  let path: string;
  try {
    path = decodeURIComponent(new URL(req.url ?? "/", "http://local").pathname);
  } catch {
    return send(400, { error: "Invalid request URL. Encode ids in paths with encodeURIComponent." });
  }
  if (!path.startsWith("/api/")) return next ? next() : send(404, { error: `Not found. The app's API is under /api: ${ROUTES}.` });
  const method = req.method ?? "GET";
  const sub = path.slice(5).replace(/\/$/, "");
  try {
    // The quote PDF, version n, rendered from the quote as it is now.
    const pdf = method === "GET" && /^quotes\/([^/]+)\/pdf\/(\d+)$/.exec(sub);
    if (pdf) {
      const flow = flowOr404(pdf[1]!);
      const versions = (flow.steps.find((s) => s.name === "pdf")?.data as { versions?: PdfVersion[] } | undefined)?.versions ?? [];
      const version = versions.find((v) => v.n === Number(pdf[2])) ?? fail(`No PDF version ${pdf[2]} of this quote. It has ${versions.length}.`, 404);
      return void res.writeHead(200, { "content-type": "application/pdf" }).end(await quotePdf(flow, version));
    }
    const match = routes.map(([m, re, handle]) => [m, re.exec(sub), handle] as const).find(([m, found]) => m === method && found);
    if (!match) return send(404, { error: `No route ${method} ${path}. Routes: ${ROUTES}.` });
    send(200, await match[2](req, match[1]![1] ?? ""));
  } catch (err) {
    if (res.headersSent) return void res.end();
    req.resume();
    send(err instanceof RequestError ? err.status : 500, { error: (err as Error).message });
  }
}
