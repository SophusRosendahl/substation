/**
 * SubstationBrowserClient against a real engine over HTTP, with Node's
 * EventSource. Run with `node --experimental-eventsource --import tsx --test`.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { defineTool, defineInteraction, type ArtifactRef, type Principal } from "@substation-ai/core";
import { createEngine, createHandler, sqliteStorage } from "@substation-ai/engine";
import { SubstationBrowserClient } from "../src/client.js";

const human: Principal = { kind: "human", id: "u1" };
const AUTO_REASON = "Rule: edits starting with 'auto' apply directly";

/** A real engine behind a server whose event streams the test can refuse, drop, slow down or rewind. */
async function setup(t: TestContext) {
  const edit = defineTool({
    name: "edit",
    description: "Edit a doc.",
    input: z.object({ docId: z.string(), text: z.string() }),
    target: ({ docId }) => `doc:${docId}`,
    policy: ({ text }) => (text.startsWith("auto") ? { decision: "auto", reason: AUTO_REASON } : "propose"),
    execute: () => undefined,
  });
  const engine = createEngine({
    interactions: [defineInteraction({ name: "mention", trigger: { on: "comment.created" }, context: [], instructions: "", tools: [edit] })],
    storage: sqliteStorage(":memory:"),
    claimWaitMs: 50,
  });
  const handler = createHandler(engine);
  const net = {
    /** Answer stream requests with 502, as a proxy does while the app restarts. */
    refuseStreams: false,
    /** Make the server replay the whole log on every stream (as if it ignored the resume position). */
    replayAll: false,
    /** Hold the answer to the next request whose path starts with this, for `ms`. */
    slow: undefined as { path: string; ms: number } | undefined,
    /** Stream URLs requested, in order. */
    streamUrls: [] as string[],
    /** `ready` messages sent. */
    ready: 0,
  };
  const open = new Set<ServerResponse>();
  const server = createServer((req, res) => {
    if (net.slow && req.url?.startsWith(net.slow.path)) {
      const { ms } = net.slow;
      net.slow = undefined;
      const end = res.end.bind(res) as (...args: unknown[]) => ServerResponse;
      res.end = ((...args: unknown[]) => (setTimeout(() => end(...args), ms), res)) as typeof res.end;
    }
    if (req.url?.startsWith("/substation/events/stream")) {
      net.streamUrls.push(req.url);
      if (net.refuseStreams) return void res.writeHead(502).end("Bad gateway");
      if (net.replayAll) {
        req.url = req.url.replace(/after=\d+/, "after=0");
        delete req.headers["last-event-id"];
      }
      open.add(res);
      res.on("close", () => open.delete(res));
      const write = res.write.bind(res) as (...args: unknown[]) => boolean;
      res.write = ((chunk: unknown, ...rest: unknown[]) => {
        if (String(chunk).startsWith("event: ready")) net.ready++;
        return write(chunk, ...rest);
      }) as typeof res.write;
      // The EventSource's own reconnect waits 3 s by default; keep the tests fast.
      const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => ServerResponse;
      res.writeHead = ((...args: unknown[]) => (writeHead(...args), write("retry: 20\n\n"), res)) as typeof res.writeHead;
    }
    void handler(req, res);
  });
  server.listen(0);
  await once(server, "listening");
  const client = new SubstationBrowserClient({ baseUrl: `http://localhost:${(server.address() as AddressInfo).port}/substation`, user: human });
  t.after(() => {
    client.close();
    server.closeAllConnections();
    server.close();
    engine.close();
  });

  let n = 0;
  /** A human tags the agent, and the agent calls `edit` on `doc:<docId>`. */
  async function agentEdits(docId: string, text: string) {
    n++;
    await engine.record({ artifact: `comment:c${n}`, change: "created", actor: human });
    const pkg = (await engine.claim({ harness: "test" }))!;
    return engine.callTool(pkg.run.id, "edit", { input: { docId, text }, idempotencyKey: `k${n}` });
  }
  const touch = (artifact: ArtifactRef, meta?: Record<string, string>) =>
    engine.record({ artifact, change: "updated", actor: human, ...(meta ? { meta } : {}) });
  return { engine, client, net, agentEdits, touch, openStreams: () => open.size, dropStreams: () => open.forEach((r) => r.socket?.destroy()) };
}

async function until<T>(what: string, fn: () => T, ms = 3000): Promise<Exclude<T, false | 0 | "" | null | undefined>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = fn();
    if (value) return value as Exclude<T, false | 0 | "" | null | undefined>;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(10);
  }
}

const targetsOf = (url: string) => new URL(url, "http://x").searchParams.getAll("target");

test("reconnects with backoff after the browser gives up, and resumes without gaps or duplicates", async (t) => {
  const { client, net, touch, dropStreams } = await setup(t);
  const warn = t.mock.method(console, "warn", () => undefined);
  const seen: number[] = [];
  client.watch("doc:d1", (e) => seen.push(e.seq));
  await until("the stream", () => net.ready === 1);
  const e1 = await touch("doc:d1");
  await until("e1", () => seen.length === 1);

  // The connection drops and the server refuses the browser's own retry, so it gives up (CLOSED).
  net.refuseStreams = true;
  dropStreams();
  await until("a refused retry", () => net.streamUrls.length === 2);
  const e2 = await touch("doc:d1");
  const e3 = await touch("doc:d1");
  net.refuseStreams = false;

  await until("the missed events", () => seen.length === 3, 5000);
  await sleep(50);
  assert.deepEqual(seen, [e1.seq, e2.seq, e3.seq]);
  assert.match(net.streamUrls.at(-1)!, new RegExp(`after=${e1.seq}\\b`));
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0]!.arguments[0]), /retrying with backoff/);
});

test("drops events it has already delivered", async (t) => {
  const { client, net, touch } = await setup(t);
  const seen: number[] = [];
  client.watch("doc:d1", (e) => seen.push(e.seq));
  await until("the stream", () => net.ready === 1);
  const e1 = await touch("doc:d1");
  const e2 = await touch("doc:d1");
  await until("e1 and e2", () => seen.length === 2);

  // Watching another target reopens the stream; the server replays the whole log.
  net.replayAll = true;
  client.watch("doc:d2", () => undefined);
  await until("the reopened stream", () => net.ready === 2);
  const e3 = await touch("doc:d1");
  await until("e3", () => seen.length >= 3);
  await sleep(50);
  assert.deepEqual(seen, [e1.seq, e2.seq, e3.seq]);
});

test("a bad target fails only its own hook, never the shared stream", async (t) => {
  const { client, net, agentEdits } = await setup(t);
  const logged = t.mock.method(console, "error", () => undefined);
  client.subscribeProposals("doc:d1", () => undefined);
  client.subscribeProposals("doc:", () => undefined);

  const bad = client.proposals("doc:");
  assert.equal(bad.loading, false);
  assert.match(bad.error?.message ?? "", /target must be an artifact reference "type:id" .*got "doc:"\. If the id is still loading/);
  assert.equal(logged.mock.callCount(), 1);
  assert.throws(() => client.watch("doc:my doc", () => undefined), /no empty part or whitespace/);

  await until("the stream", () => net.ready === 1);
  await agentEdits("d1", "Cap liability at 1x fees");
  await until("the proposal", () => client.proposals("doc:d1").data?.length === 1);
  assert.deepEqual(net.streamUrls.map(targetsOf), [["doc:d1"]]);
});

test("the stream URL holds only the targets watched now", async (t) => {
  const { client, net, openStreams } = await setup(t);
  const stop = new Map((["doc:a", "doc:b", "doc:c"] as const).map((target) => [target, client.watch(target, () => undefined)]));
  await until("the stream", () => net.ready === 1);
  assert.deepEqual(targetsOf(net.streamUrls[0]!), ["doc:a", "doc:b", "doc:c"]);

  // React StrictMode unsubscribes and subscribes again at once: the stream stays as it is.
  stop.get("doc:a")!();
  stop.set("doc:a", client.watch("doc:a", () => undefined));
  await sleep(50);
  assert.equal(net.streamUrls.length, 1);

  stop.get("doc:b")!();
  await until("the reopened stream", () => net.ready === 2);
  assert.deepEqual(targetsOf(net.streamUrls[1]!), ["doc:a", "doc:c"]);

  stop.get("doc:a")!();
  stop.get("doc:c")!();
  await until("no open stream", () => openStreams() === 0);
  assert.equal(net.streamUrls.length, 2);
});

test("targets that do not fit in one URL are split across streams, and each listener gets an event once", async (t) => {
  const { client, net, touch } = await setup(t);
  const targets = Array.from({ length: 300 }, (_, i): ArtifactRef => `doc:${"x".repeat(30)}${i}`);
  const seen = new Map<string, number>();
  for (const target of targets) client.watch(target, () => seen.set(target, (seen.get(target) ?? 0) + 1));
  await until("the streams", () => net.streamUrls.flatMap(targetsOf).length === targets.length && net.ready === net.streamUrls.length);
  assert.ok(net.streamUrls.length > 1);
  assert.ok(net.streamUrls.every((url) => url.length < 6000));
  assert.deepEqual(net.streamUrls.flatMap(targetsOf).sort(), [...targets].sort());

  // On the first stream by artifact, on the last by meta.target.
  await touch(targets[0]!, { target: targets[299]! });
  await until("the event", () => seen.get(targets[0]!) && seen.get(targets[299]!));
  await sleep(50);
  // Two streams deliver independently, so compare without order.
  assert.deepEqual(new Map(seen), new Map([[targets[0], 1], [targets[299], 1]]));
});

test("an older answer that arrives late does not overwrite newer data", async (t) => {
  const { client, net, agentEdits } = await setup(t);
  net.slow = { path: "/substation/proposals", ms: 300 };
  client.subscribeProposals("doc:d1", () => undefined); // its first load sees no proposals, and answers last
  await until("the stream", () => net.ready === 1);
  await agentEdits("d1", "Cap liability at 1x fees");
  await until("the proposal", () => client.proposals("doc:d1").data?.length === 1);
  await sleep(400);
  assert.equal(client.proposals("doc:d1").data?.length, 1);
});

test("a cache subscribed again loads fresh data", async (t) => {
  const { client, net, agentEdits, touch } = await setup(t);
  client.watch("doc:other", () => undefined);
  const unmount = client.subscribeProposals("doc:d1", () => undefined);
  await until("the first load", () => net.ready === 1 && client.proposals("doc:d1").data);
  unmount();
  await until("the stream without doc:d1", () => net.ready === 2);

  await agentEdits("d1", "Cap liability at 1x fees"); // nobody watches doc:d1
  await touch("doc:other"); // the stream's position moves past the proposal
  client.subscribeProposals("doc:d1", () => undefined);
  await until("the proposal", () => client.proposals("doc:d1").data?.length === 1);
});

test("tool calls: ids, the policy's reason, and executed calls that survive a remount", async (t) => {
  const { client, net, agentEdits } = await setup(t);
  const unmount = client.subscribeToolCalls("edit", "doc:d1", () => undefined);
  await until("the stream", () => net.ready === 1);
  await agentEdits("d1", "auto: fix a typo");
  await agentEdits("d1", "Cap liability at 1x fees");
  const [executed, proposed] = await until("both calls", () => {
    const calls = client.toolCalls("edit", "doc:d1").data;
    return calls?.length === 2 && calls;
  });
  assert.equal(executed!.status, "executed");
  assert.equal(executed!.reason, AUTO_REASON);
  assert.match(executed!.id, new RegExp(`^${executed!.run}#\\d+$`));
  assert.equal(proposed!.status, "pending");
  assert.equal(proposed!.id, proposed!.proposal?.id);

  unmount();
  client.subscribeToolCalls("edit", "doc:d1", () => undefined);
  await agentEdits("d1", "Add a notice period");
  const calls = await until("the new proposal", () => {
    const calls = client.toolCalls("edit", "doc:d1").data;
    return calls?.length === 3 && calls;
  });
  assert.ok(calls.some((c) => c.id === executed!.id));
});

test("a run's detail: each call with its result, live as the run reports progress and finishes", async (t) => {
  const { engine, client, net } = await setup(t);
  await engine.record({ artifact: "comment:c1", change: "created", actor: human });
  const pkg = (await engine.claim({ harness: "test" }))!;
  const runId = pkg.run.id;
  client.subscribeRun(runId, () => undefined);
  await until("the stream", () => net.ready === 1);
  await engine.callTool(runId, "edit", { input: { docId: "d1", text: "Cap at 1x" }, idempotencyKey: "a" });
  await engine.callTool(runId, "report_progress", { input: { message: "Drafting" }, idempotencyKey: "b" });
  const detail = await until("the call and the progress line", () => {
    const d = client.run(runId).data?.detail.filter((e) => e.kind !== "prompt");
    return d?.length === 2 && d;
  });
  assert.deepEqual(detail.map((d) => (d.kind === "tool_call" ? `${d.tool}:${d.result.status}` : d.kind === "progress" ? `progress:${d.message}` : "prompt")), ["edit:proposed", "progress:Drafting"]);
  await engine.callTool(runId, "finish", { input: { outcome: "done", summary: "Proposed a cap" }, idempotencyKey: "c" });
  await until("done", () => client.run(runId).data?.run.status === "done");
});

test("reject sends only the user, and engine errors keep the message that states the fix", async (t) => {
  const { client, agentEdits } = await setup(t);
  const result = await agentEdits("d1", "Cap liability at 1x fees");
  assert.equal(result.status, "proposed");
  const id = result.status === "proposed" ? result.proposalId : "";
  const rejected = await client.reject(id);
  assert.equal(rejected.status, "rejected");
  await assert.rejects(client.reject(id), /is rejected; only pending proposals can be approved or rejected/);
});

test("a baseUrl that is not the engine gives an error that says how to fix it", async (t) => {
  const other = createServer((_req, res) => void res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>"));
  other.listen(0);
  await once(other, "listening");
  const client = new SubstationBrowserClient({ baseUrl: `http://localhost:${(other.address() as AddressInfo).port}`, user: human });
  t.mock.method(console, "warn", () => undefined); // the stream is refused too
  t.after(() => {
    client.close();
    other.closeAllConnections();
    other.close();
  });
  client.subscribeRuns("comment:c1", () => undefined);
  assert.equal(client.runs("comment:c1").loading, true);
  const error = await until("the error", () => client.runs("comment:c1").error);
  assert.match(error.message, /answered HTTP 200 but is not the Substation engine\. Set baseUrl/);
  assert.equal(client.runs("comment:c1").loading, false);
});
