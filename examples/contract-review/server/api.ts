/**
 * The app's own API: ordinary app traffic, not mediated by agentos. People's
 * comments and task changes go through the agent modules' doors (`post`,
 * `create`, `update`, `comment`), which store them and record their events;
 * rule changes are recorded here with `meta.target = doc:<docId>`, so a page
 * watching the document sees them live.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { formatZodError, type Principal } from "@agentos/core";
import { commentInput, commentShape, RequestError, sectionName, taskChange, taskCommentInput, taskInput } from "@agentos/kits";
import { z } from "zod";
import { comments, tasks } from "../agent/actions.js";
import { documents, rules, setRule, taskStore, threads } from "../agent/db.js";
import { engine } from "../agent/engine.js";
import { people, seed } from "../agent/seed.js";

/** v0 has no auth: one demo user. */
export const user: Principal = { kind: "human", id: "u_demo", name: "Sam (Legal)" };

const ruleInput = z.object({ docId: z.string().min(1), blockId: z.string().min(1).optional(), decision: z.enum(["auto", "propose", "deny"]), note: z.string().max(200).default("") });

/** Reads a JSON body (Content-Type: application/json, so another site cannot post here) and validates it. */
async function json<T>(req: IncomingMessage, schema: z.ZodType<T>, shape: string): Promise<T> {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) throw new RequestError("Send the body as JSON with Content-Type: application/json.", 415);
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
    if (chunks.reduce((n, c) => n + c.length, 0) > 1_000_000) throw new RequestError(`The body is over 1 MB. Send ${shape}.`, 413);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError(`The body is not valid JSON. Send ${shape}.`);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new RequestError(`${formatZodError(parsed.error)}. Send ${shape}.`);
  return parsed.data;
}

const docOr404 = (id: string) => documents.get(id) ?? fail(`No document ${id}. List documents with GET /api/docs.`, 404);
function fail(message: string, status = 400): never {
  throw new RequestError(message, status);
}

type Route = [method: string, path: RegExp, handle: (req: IncomingMessage, id: string) => unknown];
const routes: Route[] = [
  ["GET", /^me$/, () => user],
  ["GET", /^people$/, () => people],
  ["GET", /^docs$/, () => documents.list()],
  ["GET", /^docs\/([^/]+)$/, (_, id) => docOr404(id)],
  ["GET", /^docs\/([^/]+)\/comments$/, (_, id) => threads.ofDoc(id)],
  // Puts a document back to its seed text: for replaying the demo (and the e2e scenarios) on the same data.
  ["POST", /^docs\/([^/]+)\/reset$/, async (_, id) => {
    const seeded = seed.find((d) => d.id === id) ?? fail(`No seeded document ${id}. List documents with GET /api/docs.`, 404);
    documents.saveBlocks(id, seeded.blocks);
    await engine.record({ artifact: `doc:${id}`, change: "updated", actor: user });
    return documents.get(id);
  }],
  ["POST", /^comments$/, async (req) => comments.post(engine, await json(req, commentInput, commentShape), user)],
  ["GET", /^rules$/, () => rules.all().map((r) => ({ ...r, section: r.blockId ? sectionName(documents.get(r.docId)?.blocks.find((b) => b.id === r.blockId), r.blockId) : null }))],
  ["POST", /^rules$/, async (req) => {
    const input = await json(req, ruleInput, '{ docId, blockId?, decision: "auto" | "propose" | "deny", note? }');
    const doc = documents.get(input.docId) ?? fail(`No document "${input.docId}". Valid ids: ${documents.list().map((d) => d.id).join(", ")}.`);
    if (input.blockId && !doc.blocks.some((b) => b.id === input.blockId)) fail(`No section ${input.blockId} in ${doc.title}. Use a block id from GET /api/docs/${doc.id}, or omit blockId for the whole document.`);
    const { rule, replaced } = setRule(input);
    await engine.record({ artifact: `rule:${rule.id}`, change: replaced ? "updated" : "created", actor: user, meta: { target: `doc:${doc.id}` } });
    return rule;
  }],
  ["DELETE", /^rules\/([^/]+)$/, async (_, id) => {
    const rule = rules.get(id) ?? fail(`No rule ${id}. List rules with GET /api/rules.`, 404);
    rules.remove(id);
    await engine.record({ artifact: `rule:${id}`, change: "deleted", actor: user, meta: { target: `doc:${rule.docId}` } });
    return { ok: true };
  }],
  ["GET", /^tasks$/, () => taskStore.list()],
  ["POST", /^tasks$/, async (req) => tasks.create(engine, await json(req, taskInput, "{ title, body?, assignee?, docId? }"), user)],
  ["PATCH", /^tasks\/([^/]+)$/, async (req, id) => tasks.update(engine, id, await json(req, taskChange, '{ status?: "todo" | "in_progress" | "in_review" | "done", assignee? }'), user)],
  ["GET", /^tasks\/([^/]+)\/activity$/, (_, id) => (taskStore.get(id) ? taskStore.activity(id) : fail(`No task ${id}. List tasks with GET /api/tasks.`, 404))],
  ["POST", /^tasks\/([^/]+)\/comments$/, async (req, id) => tasks.comment(engine, id, (await json(req, taskCommentInput, "{ body }")).body, user)],
];
const ROUTES = routes.map(([method, path]) => `${method} /api/${path.source.slice(1, -1).replaceAll("([^/]+)", ":id").replaceAll("\\/", "/")}`).join(", ");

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
  const match = routes.map(([m, re, handle]) => [m, re.exec(sub), handle] as const).find(([m, found]) => m === method && found);
  try {
    if (!match) return send(404, { error: `No route ${method} ${path}. Routes: ${ROUTES}.` });
    send(200, await match[2](req, match[1]![1] ?? ""));
  } catch (err) {
    if (res.headersSent) return void res.end();
    req.resume();
    send(err instanceof RequestError ? err.status : 500, { error: (err as Error).message });
  }
}
