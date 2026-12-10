/**
 * The HTTP contract over a plain Node `(req, res, next?)` handler. Works as
 * Connect/Express/Vite middleware and from `http.createServer`.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ArtifactRef, HttpContract, Principal } from "@agentos/core";
import { EngineError, type Engine } from "./engine.js";

export type NodeHandler = (req: IncomingMessage, res: ServerResponse, next?: (err?: unknown) => void) => Promise<void>;

export interface HandlerOptions {
  /** Mount path. Default `/agentos`. */
  basePath?: string;
}

type Body<R extends keyof HttpContract> = HttpContract[R]["body"];

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new EngineError(413, "Request body is over 1 MB. Send references, not content.");
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new EngineError(400, "Request body is not valid JSON. Send Content-Type: application/json with a JSON body.");
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function targets(url: URL): ArtifactRef[] {
  const list = url.searchParams.getAll("target");
  if (!list.length) throw new EngineError(400, `Add ?target=<artifact>, e.g. ?target=doc:contract.`);
  return list as ArtifactRef[];
}

export function createHandler(engine: Engine, options: HandlerOptions = {}): NodeHandler {
  const base = (options.basePath ?? "/agentos").replace(/\/$/, "");

  return async (req, res, next) => {
    const url = new URL(req.url ?? "/", "http://local");
    if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) {
      if (next) return next();
      return send(res, 404, { error: `Not an agentos route. agentos is mounted under ${base}.` });
    }
    const path = url.pathname.slice(base.length) || "/";
    const method = req.method ?? "GET";
    const parts = path.split("/").filter(Boolean).map(decodeURIComponent);

    try {
      // POST /runs/claim
      if (method === "POST" && path === "/runs/claim") {
        const body: Body<"POST /runs/claim"> = await readJson(req);
        const abort = new AbortController();
        res.on("close", () => abort.abort());
        return send(res, 200, await engine.claim(body, abort.signal));
      }
      // POST /runs/:runId/tools/:tool
      if (method === "POST" && parts[0] === "runs" && parts[2] === "tools" && parts.length === 4) {
        const body: Body<"POST /runs/:runId/tools/:tool"> = await readJson(req);
        return send(res, 200, await engine.callTool(parts[1]!, parts[3]!, body));
      }
      // POST /runs/:runId/approvals
      if (method === "POST" && parts[0] === "runs" && parts[2] === "approvals" && parts.length === 3) {
        const body: Body<"POST /runs/:runId/approvals"> = await readJson(req);
        return send(res, 200, await engine.requestApproval(parts[1]!, body));
      }
      // GET /approvals?target=
      if (method === "GET" && path === "/approvals") {
        const [target] = targets(url);
        return send(res, 200, await engine.approvals(target!));
      }
      // GET /approvals/:id?wait=
      if (method === "GET" && parts[0] === "approvals" && parts.length === 2) {
        const abort = new AbortController();
        res.on("close", () => abort.abort());
        const wait = Number(url.searchParams.get("wait") ?? 0);
        if (!Number.isFinite(wait) || wait < 0) throw new EngineError(400, `wait must be milliseconds, e.g. ?wait=30000 (max 60000).`);
        return send(res, 200, await engine.approval(parts[1]!, wait, abort.signal));
      }
      // POST /approvals/:id/answer
      if (method === "POST" && parts[0] === "approvals" && parts[2] === "answer" && parts.length === 3) {
        const body: Body<"POST /approvals/:approvalId/answer"> = await readJson(req);
        return send(res, 200, await engine.answer(parts[1]!, body));
      }
      // POST /runs/:runId/cancel
      if (method === "POST" && parts[0] === "runs" && parts[2] === "cancel" && parts.length === 3) {
        const body: Body<"POST /runs/:runId/cancel"> = await readJson(req);
        return send(res, 200, await engine.cancel(parts[1]!, body.by));
      }
      // GET /runs?target=
      if (method === "GET" && path === "/runs") {
        const [target] = targets(url);
        return send(res, 200, await engine.runs(target!));
      }
      // GET /runs/:runId
      if (method === "GET" && parts[0] === "runs" && parts.length === 2) {
        return send(res, 200, await engine.run(parts[1]!));
      }
      // POST /events
      if (method === "POST" && path === "/events") {
        const body: Body<"POST /events"> = await readJson(req);
        return send(res, 200, await engine.record(body));
      }
      // GET /events/stream?target=
      if (method === "GET" && path === "/events/stream") {
        return await stream(engine, url, req, res);
      }
      // GET /proposals?target=
      if (method === "GET" && path === "/proposals") {
        const [target] = targets(url);
        return send(res, 200, await engine.proposals(target!));
      }
      // POST /proposals/:id/approve | reject
      if (method === "POST" && parts[0] === "proposals" && parts.length === 3) {
        const body: { by: Principal; reason?: string } = await readJson(req);
        if (parts[2] === "approve") return send(res, 200, await engine.approve(parts[1]!, body.by));
        if (parts[2] === "reject") return send(res, 200, await engine.reject(parts[1]!, body.by, body.reason));
      }
      return send(res, 404, {
        error: `No route ${method} ${path}. See HttpContract in @agentos/core for the routes under ${base}.`,
      });
    } catch (err) {
      // Not instanceof: under Vite dev the engine and this handler can load separate copies of the class.
      const status = (err as Error)?.name === "EngineError" && typeof (err as EngineError).status === "number" ? (err as EngineError).status : 500;
      if (!res.headersSent) send(res, status, { error: (err as Error).message });
      else res.end();
    }
  };
}

/**
 * SSE: one `LogEvent` per message, `id` = seq. Pass `?after=<seq>` or
 * Last-Event-ID to catch up. The first message is `event: ready` with the log
 * position the stream starts from, so a client can resume without gaps.
 */
async function stream(engine: Engine, url: URL, req: IncomingMessage, res: ServerResponse) {
  const list = targets(url);
  // Validate before the stream opens, so a bad target is a 400 rather than a silently closed stream.
  engine.subscribe(list, () => undefined)();
  const afterParam = url.searchParams.get("after") ?? req.headers["last-event-id"];
  const after = afterParam ? Number(afterParam) : undefined;

  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-store",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  res.write(": connected\n\n");

  let lastSent = after ?? 0;
  const write = (e: { seq: number }) => {
    if (e.seq <= lastSent) return;
    lastSent = e.seq;
    res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
  };
  // Subscribe first, buffer, then send the backlog, so nothing falls between the two.
  const buffer: { seq: number }[] = [];
  let live = false;
  const unsubscribe = engine.subscribe(list, (e) => (live ? write(e) : buffer.push(e)));
  if (after !== undefined) {
    for (const e of await engine.storage.eventsFor(list, after)) write(e);
  }
  res.write(`event: ready\ndata: ${JSON.stringify({ seq: Math.max(lastSent, await engine.storage.latestSeq()) })}\n\n`);
  live = true;
  buffer.sort((a, b) => a.seq - b.seq).forEach(write);

  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
  req.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
}
