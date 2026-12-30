/**
 * The HTTP transport: createHandler on a real server (port 0), called with
 * fetch and raw sockets. Every test closes its server and engine.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { defineInteraction, ENGINE_HEADER, type LogEvent, type Principal, type StreamReady } from "@substation-ai/core";
import { createEngine, createHandler, sqliteStorage } from "../src/index.js";

const human = { kind: "human", id: "u1" } as const;

async function serve(t: TestContext) {
  const engine = createEngine({
    interactions: [defineInteraction({ name: "mention", trigger: { on: "comment.created" }, context: [], instructions: "", tools: [] })],
    storage: sqliteStorage(":memory:"),
  });
  const server = createServer(createHandler(engine)).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  t.after(() => {
    server.closeAllConnections();
    server.close();
    engine.close();
  });
  const base = `http://127.0.0.1:${port}`;
  const post = (path: string, body: BodyInit, type = "application/json") =>
    fetch(`${base}${path}`, { method: "POST", headers: { "content-type": type }, body });
  const record = (artifact: `${string}:${string}`, meta?: Record<string, string>) =>
    engine.record({ artifact, change: "updated", actor: human, ...(meta ? { meta } : {}) });
  return { base, port, post, record };
}

async function error(res: Response, status: number, pattern: RegExp) {
  assert.equal(res.status, status);
  assert.equal(res.headers.get(ENGINE_HEADER), "1");
  const body = (await res.json()) as { error: string };
  assert.match(body.error, pattern);
}

/** Sends a raw request line, for targets fetch would normalise. Resolves with the status code. */
function rawStatus(port: number, requestLine: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let out = "";
    socket.on("data", (d) => (out += d));
    socket.on("end", () => resolve(Number(out.split(" ")[1])));
    socket.on("error", reject);
    socket.write(`${requestLine}\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
  });
}

type Frame = { id?: string; event?: string; data?: string };

/** Opens an SSE stream and reads it one message at a time (comments skipped). */
async function openStream(t: TestContext, url: string, headers: Record<string, string> = {}) {
  const abort = new AbortController();
  t.after(() => abort.abort());
  const res = await fetch(url, { headers, signal: abort.signal });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  async function next(): Promise<Frame> {
    for (;;) {
      const end = buffer.indexOf("\n\n");
      if (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const frame: Frame = {};
        for (const line of block.split("\n")) {
          if (!line || line.startsWith(":")) continue;
          const colon = line.indexOf(":");
          frame[line.slice(0, colon) as keyof Frame] = line.slice(colon + 1).replace(/^ /, "");
        }
        if (Object.keys(frame).length) return frame;
        continue;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error("The stream ended before the next message.");
      buffer += value;
    }
  }
  const event = async () => {
    const frame = await next();
    assert.equal(frame.event, undefined, `expected an event, got ${JSON.stringify(frame)}`);
    const e = JSON.parse(frame.data!) as LogEvent;
    assert.equal(frame.id, String(e.seq));
    return e;
  };
  const ready = async () => {
    const frame = await next();
    assert.equal(frame.event, "ready", `expected ready, got ${JSON.stringify(frame)}`);
    const r = JSON.parse(frame.data!) as StreamReady;
    assert.equal(frame.id, String(r.seq));
    return r.seq;
  };
  return { res, event, ready };
}

test("a malformed path is a 400 and the server keeps answering", async (t) => {
  const { base, port } = await serve(t);
  await error(await fetch(`${base}/substation/runs/%E0%A4%A`), 400, /encodeURIComponent/);
  assert.equal(await rawStatus(port, "GET //[ HTTP/1.1"), 400);
  await error(await fetch(`${base}/substation/runs/r_missing`), 404, /Run r_missing does not exist/);
});

test("unknown routes are 404s that say where the routes are", async (t) => {
  const { base } = await serve(t);
  await error(await fetch(`${base}/substation/nope`), 404, /No route GET \/nope\. See HttpContract/);
  await error(await fetch(`${base}/elsewhere`), 404, /mounted under \/substation/);
});

test("bodies must be JSON objects sent as application/json", async (t) => {
  const { post } = await serve(t);
  const event = JSON.stringify({ artifact: "doc:d1", change: "updated", actor: human });
  await error(await post("/substation/events", event, "text/plain"), 415, /Content-Type: application\/json/);
  await error(await post("/substation/events", "null"), 400, /must be a JSON object/);
  await error(await post("/substation/events", "[]"), 400, /must be a JSON object/);
  await error(await post("/substation/events", "{"), 400, /not valid JSON/);
  const ok = await post("/substation/events", event);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get(ENGINE_HEADER), "1");
  assert.equal(((await ok.json()) as LogEvent).artifact, "doc:d1");
});

test("a body over 1 MB is a 413 that states the fix, with or without Content-Length", async (t) => {
  const { base, post } = await serve(t);
  const big = `{"pad":"${"x".repeat(1_000_000)}"}`;
  await error(await post("/substation/events", big), 413, /over 1 MB\. Send references/);
  const chunked = new Blob([big]).stream();
  const res = await fetch(`${base}/substation/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: chunked,
    duplex: "half",
  } as RequestInit);
  await error(res, 413, /over 1 MB/);
  await error(await fetch(`${base}/substation/nope`), 404, /No route/);
});

test("SSE: ready carries the log head, then the target's events (and those with meta.target) arrive live", async (t) => {
  const { base, record } = await serve(t);
  await record("doc:d1");
  await record("doc:d1");
  const stream = await openStream(t, `${base}/substation/events/stream?target=doc:d1`);
  assert.equal(stream.res.status, 200);
  assert.equal(stream.res.headers.get("content-type"), "text/event-stream");
  assert.equal(stream.res.headers.get(ENGINE_HEADER), "1");
  assert.equal(await stream.ready(), 2);
  await record("doc:d2");
  await record("comment:c9", { target: "doc:d1" });
  await record("doc:d1");
  assert.deepEqual([(await stream.event()).seq, (await stream.event()).seq], [4, 5]);
});

test("SSE resume: the later of ?after and Last-Event-ID wins; backlog comes before ready", async (t) => {
  const { base, record } = await serve(t);
  for (let i = 0; i < 4; i++) await record("doc:d1");
  const stream = await openStream(t, `${base}/substation/events/stream?target=doc:d1&after=1`, { "last-event-id": "3" });
  assert.equal((await stream.event()).seq, 4);
  assert.equal(await stream.ready(), 4);
  await record("doc:d1");
  assert.equal((await stream.event()).seq, 5);
});

test("SSE resume past the log end is clamped, so live events still arrive", async (t) => {
  const { base, record } = await serve(t);
  await record("doc:d1");
  await record("doc:d1");
  const stream = await openStream(t, `${base}/substation/events/stream?target=doc:d1&after=99`);
  assert.equal(await stream.ready(), 2);
  await record("doc:d1");
  assert.equal((await stream.event()).seq, 3);
});

test("SSE rejects a bad after, a bad target and a missing target before the stream opens", async (t) => {
  const { base } = await serve(t);
  await error(await fetch(`${base}/substation/events/stream?target=doc:d1&after=abc`), 400, /after must be a log seq/);
  await error(await fetch(`${base}/substation/events/stream?target=doc:d1`, { headers: { "last-event-id": "-1" } }), 400, /Last-Event-ID must be a log seq/);
  await error(await fetch(`${base}/substation/events/stream?target=nope`), 400, /artifact reference "type:id"/);
  await error(await fetch(`${base}/substation/events/stream`), 400, /Add \?target=/);
});

test("mounted after a JSON body parser (express.json()): the parsed body is used; a body read and dropped says so", async (t) => {
  const engine = createEngine({
    interactions: [defineInteraction({ name: "mention", trigger: { on: "comment.created" }, context: [], instructions: "", tools: [] })],
    storage: sqliteStorage(":memory:"),
  });
  const handler = createHandler(engine);
  const server = createServer(async (req, res) => {
    // What express.json() does: read the stream, put the result on req.body.
    let raw = "";
    for await (const c of req) raw += c;
    if (req.headers["x-drop"]) return handler(req, res);
    (req as typeof req & { body?: unknown }).body = JSON.parse(raw || "{}");
    return handler(req, res);
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    engine.close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/substation`;
  const body = JSON.stringify({ artifact: "comment:c1", change: "created", actor: human });
  const ok = await fetch(`${base}/events`, { method: "POST", headers: { "content-type": "application/json" }, body });
  assert.equal(ok.status, 200, await ok.clone().text());
  const dropped = await fetch(`${base}/events`, { method: "POST", headers: { "content-type": "application/json", "x-drop": "1" }, body });
  assert.equal(dropped.status, 500);
  assert.match((await dropped.json()).error, /already read by another middleware.*Mount createHandler before your body parser/);
});

test("identify: no caller is 401; callers act as themselves; harness and human routes are kept apart", async (t) => {
  const engine = createEngine({
    interactions: [defineInteraction({ name: "mention", trigger: { on: "comment.created" }, context: [], instructions: "", tools: [] })],
    storage: sqliteStorage(":memory:"),
    claimWaitMs: 20,
  });
  const callers: Record<string, Principal> = { "Bearer harness": { kind: "agent", id: "pi" }, "Bearer sam": { kind: "human", id: "u_sam" } };
  const server = createServer(createHandler(engine, { identify: (req) => callers[req.headers.authorization ?? ""] })).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => (server.closeAllConnections(), server.close(), engine.close()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/substation`;
  const call = (path: string, as: string | undefined, body?: object) =>
    fetch(`${base}${path}`, body ? { method: "POST", headers: { "content-type": "application/json", ...(as ? { authorization: as } : {}) }, body: JSON.stringify(body) } : { headers: as ? { authorization: as } : {} });

  await error(await call("/runs?target=doc:a", undefined), 401, /Not signed in/);
  await error(await call("/runs/claim", "Bearer sam", { harness: "pi" }), 403, /harness route is only for agent or system callers/);
  assert.equal((await call("/runs/claim", "Bearer harness", { harness: "pi" })).status, 200);
  await error(await call("/proposals/p_1/approve", "Bearer harness", { by: human }), 403, /Deciding a proposal is only for human callers/);
  // A person records a change as someone else: the engine records it as them.
  const event = (await (await call("/events", "Bearer sam", { artifact: "comment:c1", change: "created", actor: { kind: "human", id: "u_boss" } })).json()) as LogEvent;
  assert.equal(event.actor.id, "u_sam");
});

test("token: the harness is let in by its token, and identify only answers for people", async (t) => {
  const engine = createEngine({ interactions: [], storage: sqliteStorage(":memory:"), claimWaitMs: 20 });
  const server = createServer(createHandler(engine, { token: "secret", identify: () => undefined })).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => (server.closeAllConnections(), server.close(), engine.close()));
  const claim = (authorization: string) =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/substation/runs/claim`, { method: "POST", headers: { "content-type": "application/json", authorization }, body: JSON.stringify({ harness: "pi" }) });
  assert.equal((await claim("Bearer secret")).status, 200);
  assert.equal((await claim("Bearer secreT")).status, 401);
  assert.equal((await claim("Bearer ")).status, 401);
});
