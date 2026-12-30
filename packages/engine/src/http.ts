/**
 * The HTTP contract over a plain Node `(req, res, next?)` handler. Works as
 * Connect/Express/Vite middleware and from `http.createServer`.
 */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { CONTRACT_VERSION, ENGINE_HEADER, type ArtifactRef, type HttpContract, type Principal, type PrincipalKind, type StreamReady } from "@substation-ai/core";
import { EngineError, type Engine } from "./engine.js";

export type NodeHandler = (req: IncomingMessage, res: ServerResponse, next?: (err?: unknown) => void) => Promise<void>;

export interface HandlerOptions {
  /** Mount path. Default `/substation`. */
  basePath?: string;
  /**
   * Who is calling. Set it whenever anyone but you can reach the engine:
   * return the person behind a UI request (from your app's session cookie;
   * the browser sends it with every request), or undefined. Your harness is
   * known by `token`. Then a request without a caller gets 401; harness routes
   * need an agent or system caller, approving, rejecting and answering a
   * human one; and the `by` (and a human's event `actor`) in a body is
   * replaced by the caller, so no one can act as someone else. Without it,
   * the engine trusts every request: fine on localhost only.
   */
  identify?: (req: IncomingMessage) => Principal | undefined | Promise<Principal | undefined>;
  /**
   * The harness's secret, sent as `Authorization: Bearer …` (its SUBSTATION_TOKEN). A request with it is the agent's, and
   * `identify` is not asked. `new Substation({ identify })` sets it for the worker it starts.
   */
  token?: string;
}

/** Whether the request carries the harness's token. */
function hasToken(req: IncomingMessage, token: string | undefined): boolean {
  if (!token) return false;
  const [sent, expected] = [Buffer.from(req.headers.authorization ?? ""), Buffer.from(`Bearer ${token}`)];
  return sent.length === expected.length && timingSafeEqual(sent, expected);
}

type Body<R extends keyof HttpContract> = HttpContract[R]["body"];

const MAX_BODY = 1_000_000;

/**
 * Reads a JSON object body. Requires `Content-Type: application/json`, which
 * also means a cross-site page cannot post here without a CORS preflight.
 */
export async function readJson(req: IncomingMessage): Promise<any> {
  // Mounted after a body parser (e.g. express.json()): the stream is spent, the parsed body is on req.body.
  const parsed = (req as IncomingMessage & { body?: unknown }).body;
  if (parsed !== undefined && req.readableEnded) {
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed) || Buffer.isBuffer(parsed)) {
      throw new EngineError(400, "Request body must be a JSON object. If a body parser runs before Substation, make it parse JSON, or mount createHandler before it.");
    }
    return parsed;
  }
  if (req.readableEnded && Number(req.headers["content-length"] ?? 0) > 0) {
    throw new EngineError(500, "The request body was already read by another middleware, so Substation cannot see it. Mount createHandler before your body parser (e.g. express.json()).");
  }
  if (Number(req.headers["content-length"] ?? 0) > MAX_BODY) {
    req.resume();
    throw new EngineError(413, "Request body is over 1 MB. Send references, not content.");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    // Keep draining past the limit so the connection stays usable for the 413.
    if (size <= MAX_BODY) chunks.push(chunk as Buffer);
  }
  if (size > MAX_BODY) throw new EngineError(413, "Request body is over 1 MB. Send references, not content.");
  if (!size) return {};
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) {
    throw new EngineError(415, "Send the body as JSON with Content-Type: application/json.");
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new EngineError(400, "Request body is not valid JSON. Send Content-Type: application/json with a JSON body.");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new EngineError(400, "Request body must be a JSON object, e.g. { \"by\": { \"kind\": \"human\", \"id\": \"u_1\" } }.");
  }
  return body;
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", [ENGINE_HEADER]: CONTRACT_VERSION });
  res.end(JSON.stringify(body));
}

function targets(url: URL): ArtifactRef[] {
  const list = url.searchParams.getAll("target");
  if (!list.length) throw new EngineError(400, `Add ?target=<artifact>, e.g. ?target=doc:contract.`);
  return list as ArtifactRef[];
}

export function createHandler(engine: Engine, options: HandlerOptions = {}): NodeHandler {
  const base = (options.basePath ?? "/substation").replace(/\/$/, "");

  return async (req, res, next) => {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://local");
    } catch {
      if (next) return next();
      return send(res, 400, { error: `Invalid request URL. Send a path under ${base}, e.g. ${base}/runs?target=doc:contract.` });
    }
    if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) {
      if (next) return next();
      return send(res, 404, { error: `Not a Substation route. Substation is mounted under ${base}.` });
    }
    const path = url.pathname.slice(base.length) || "/";
    const method = req.method ?? "GET";

    try {
      const caller: Principal | undefined = !options.identify ? undefined : hasToken(req, options.token) ? { kind: "agent", id: "worker" } : await options.identify(req);
      if (options.identify && !caller) {
        throw new EngineError(401, "Not signed in. A harness sends Authorization: Bearer <its token> (SUBSTATION_TOKEN); a browser needs the app's session.");
      }
      /** Only these kinds of caller may use the route (when `identify` is set). */
      const need = (kinds: PrincipalKind[], what: string) => {
        if (caller && !kinds.includes(caller.kind)) throw new EngineError(403, `${what} is only for ${kinds.join(" or ")} callers; this request is from ${caller.kind} ${caller.id}.`);
      };
      const harness = () => need(["agent", "system"], "This harness route");
      /** The caller acts as itself, whatever the body says. */
      const as = <B extends { by: Principal }>(body: B): B => (caller ? { ...body, by: caller } : body);
      let parts: string[];
      try {
        parts = path.split("/").filter(Boolean).map(decodeURIComponent);
      } catch {
        throw new EngineError(400, "The path is not valid percent-encoding. Encode ids with encodeURIComponent.");
      }
      // POST /runs/claim
      if (method === "POST" && path === "/runs/claim") {
        harness();
        const body: Body<"POST /runs/claim"> = await readJson(req);
        const abort = new AbortController();
        res.on("close", () => abort.abort());
        return send(res, 200, await engine.claim(body, abort.signal));
      }
      // POST /runs/:runId/tools/:tool
      if (method === "POST" && parts[0] === "runs" && parts[2] === "tools" && parts.length === 4) {
        harness();
        const body: Body<"POST /runs/:runId/tools/:tool"> = await readJson(req);
        return send(res, 200, await engine.callTool(parts[1]!, parts[3]!, body));
      }
      // POST /runs/:runId/approvals
      if (method === "POST" && parts[0] === "runs" && parts[2] === "approvals" && parts.length === 3) {
        harness();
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
        need(["human"], "Answering the agent");
        const body: Body<"POST /approvals/:approvalId/answer"> = await readJson(req);
        return send(res, 200, await engine.answer(parts[1]!, as(body)));
      }
      // POST /runs/:runId/heartbeat
      if (method === "POST" && parts[0] === "runs" && parts[2] === "heartbeat" && parts.length === 3) {
        harness();
        await readJson(req);
        return send(res, 200, await engine.heartbeat(parts[1]!));
      }
      // POST /runs/:runId/cancel
      if (method === "POST" && parts[0] === "runs" && parts[2] === "cancel" && parts.length === 3) {
        need(["human", "system"], "Cancelling a run");
        const body: Body<"POST /runs/:runId/cancel"> = await readJson(req);
        return send(res, 200, await engine.cancel(parts[1]!, as(body).by));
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
        need(["human", "system"], "Recording a change");
        const body: Body<"POST /events"> = await readJson(req);
        return send(res, 200, await engine.record(caller?.kind === "human" ? { ...body, actor: caller } : body));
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
        need(["human"], "Deciding a proposal");
        const { by } = as(await readJson(req) as Body<"POST /proposals/:proposalId/approve">);
        if (parts[2] === "approve") return send(res, 200, await engine.approve(parts[1]!, by));
        if (parts[2] === "reject") return send(res, 200, await engine.reject(parts[1]!, by));
      }
      return send(res, 404, {
        error: `No route ${method} ${path}. See HttpContract in @substation-ai/core for the routes under ${base}.`,
      });
    } catch (err) {
      // Not instanceof: under Vite dev the engine and this handler can load separate copies of the class.
      const status = (err as Error)?.name === "EngineError" && typeof (err as EngineError).status === "number" ? (err as EngineError).status : 500;
      if (!res.headersSent) send(res, status, { error: (err as Error).message });
      else res.end();
    }
  };
}

function seqParam(value: string | string[] | null | undefined, name: string): number | undefined {
  if (value == null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new EngineError(400, `${name} must be a log seq (a non-negative integer), e.g. ?after=120.`);
  return n;
}

/**
 * SSE: one `LogEvent` per message, `id` = seq. Pass `?after=<seq>` or
 * Last-Event-ID to catch up (the later of the two wins). The first message is
 * `event: ready` with the log position the stream is live from, so a client
 * can resume without gaps.
 */
async function stream(engine: Engine, url: URL, req: IncomingMessage, res: ServerResponse) {
  const list = targets(url);
  // Validate before the stream opens, so a bad target is a 400 rather than a silently closed stream.
  engine.subscribe(list, () => undefined)();
  const fromQuery = seqParam(url.searchParams.get("after"), "after");
  const fromHeader = seqParam(req.headers["last-event-id"], "Last-Event-ID");
  // Subscribe (buffering) before reading the log head, so nothing appended in between is lost.
  const buffer: { seq: number }[] = [];
  let live = false;
  let write: (e: { seq: number }) => void = () => undefined;
  const unsubscribe = engine.subscribe(
    list,
    (e) => (live ? write(e) : buffer.push(e)),
    () => res.end(), // engine closed (dev reload): the client reconnects to the new one
  );
  let latest: number;
  try {
    latest = await engine.storage.latestSeq();
  } catch (err) {
    unsubscribe();
    throw err;
  }
  const requested = fromQuery === undefined && fromHeader === undefined ? undefined : Math.max(fromQuery ?? 0, fromHeader ?? 0);
  // A position past the log's end (e.g. the data was reset) would hide every new event.
  const after = requested === undefined ? undefined : Math.min(requested, latest);

  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-store",
    connection: "keep-alive",
    "x-accel-buffering": "no",
    [ENGINE_HEADER]: CONTRACT_VERSION,
  });
  res.write(": connected\n\n");

  let lastSent = after ?? 0;
  write = (e: { seq: number }) => {
    if (e.seq <= lastSent) return;
    lastSent = e.seq;
    res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
  };
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
  req.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
  if (after !== undefined) {
    for (const e of await engine.storage.eventsFor(list, after)) write(e);
  }
  // Events after `latest` were buffered by the subscription, so the stream is live from here.
  const ready: StreamReady = { seq: Math.max(lastSent, latest) };
  res.write(`event: ready\nid: ${ready.seq}\ndata: ${JSON.stringify(ready)}\n\n`);
  live = true;
  buffer.sort((a, b) => a.seq - b.seq).forEach(write);
}
