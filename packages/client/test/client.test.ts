import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { ENGINE_HEADER, type ContextPackage } from "@substation-ai/core";
import { createClient, workLoop } from "../src/index.js";
import { human, startEngine } from "./setup.js";

async function serve(t: TestContext, handler: RequestListener) {
  const server = createServer(handler).listen(0);
  await new Promise((r) => server.once("listening", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return (server.address() as AddressInfo).port;
}

test("request errors say what to fix", async (t) => {
  // An app server without Substation at that path (e.g. SUBSTATION_URL without /substation).
  const app = await serve(t, (_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>"));
  await assert.rejects(
    createClient({ url: `http://localhost:${app}`, harness: "t" }).claim(),
    new RegExp(`^Error: http://localhost:${app}/runs/claim answered HTTP 200 but is not a Substation engine\\. SUBSTATION_URL must include the mount path \\(e\\.g\\. http://localhost:${app}/substation\\)\\.$`),
  );

  // The app server failed before reaching the engine, or an auth layer refused: the fix is not the URL.
  const broken = await serve(t, (_req, res) => res.writeHead(500, { "content-type": "text/html" }).end("Internal Server Error"));
  await assert.rejects(createClient({ url: `http://localhost:${broken}/substation`, harness: "t" }).claim(), /answered HTTP 500 before reaching the Substation engine.*Check the app server's log/);
  const locked = await serve(t, (_req, res) => res.writeHead(401).end());
  await assert.rejects(createClient({ url: `http://localhost:${locked}/substation`, harness: "t" }).claim(), /answered HTTP 401: an auth layer/);

  // Nothing listening.
  const gone = createServer().listen(0);
  await new Promise((r) => gone.once("listening", r));
  const port = (gone.address() as AddressInfo).port;
  await new Promise((r) => gone.close(r));
  await assert.rejects(
    createClient({ url: `http://localhost:${port}/substation`, harness: "t" }).claim(),
    /^Error: Cannot reach the Substation engine at http:\/\/localhost:\d+\/substation \(ECONNREFUSED\)\. Is the app server running/,
  );

  // An engine response that is not JSON.
  const odd = await serve(t, (_req, res) => res.writeHead(200, { [ENGINE_HEADER]: "1" }).end("oops"));
  await assert.rejects(createClient({ url: `http://localhost:${odd}/substation`, harness: "t" }).claim(), /answered HTTP 200 with a body that is not JSON \("oops"\)/);

  // Not a URL at all.
  assert.throws(() => createClient({ url: "localhost:5173/substation", harness: "t" }), /"localhost:5173\/substation" is not an engine URL\. Pass \{ url \} or set SUBSTATION_URL/);
});

test("workLoop ends every run: with the handler's result, failed when it throws, untouched when the agent finished", async (t) => {
  const { engine, client, trigger } = await startEngine(t);
  for (const id of ["c1", "c2", "c3"]) await trigger(id);
  const stop = new AbortController();
  const handled: string[] = [];
  const done = workLoop(
    client,
    async (pkg: ContextPackage) => {
      handled.push(pkg.run.about);
      if (pkg.run.about === "comment:c1") return { outcome: "done", summary: "Handled." };
      if (pkg.run.about === "comment:c2") throw new Error("boom");
      await client.callTool(pkg.run.id, "finish", { outcome: "done", summary: "The agent finished." }, "f1");
      stop.abort();
    },
    { signal: stop.signal, log: () => {} },
  );
  await done;
  assert.deepEqual(handled, ["comment:c1", "comment:c2", "comment:c3"]);
  const summaries = await Promise.all(["c1", "c2", "c3"].map(async (id) => (await engine.runs(`comment:${id}`))[0]));
  assert.deepEqual(
    summaries.map((r) => [r?.status, r?.summary]),
    [
      ["done", "Handled."],
      ["failed", "Harness error: boom"],
      ["done", "The agent finished."],
    ],
  );
});

test("workLoop: stopping mid-run ends that run failed, then the loop returns", async (t) => {
  const { engine, client, trigger } = await startEngine(t);
  await trigger();
  const stop = new AbortController();
  await workLoop(
    client,
    async (_pkg, { signal }) => {
      stop.abort();
      signal.throwIfAborted();
    },
    { signal: stop.signal, log: () => {} },
  );
  const [run] = await engine.runs("comment:c1");
  assert.equal(run?.status, "failed");
  assert.equal(run?.summary, "Harness stopped before the run finished.");
});


test("callTool retries a moment's outage with the same key", async (t) => {
  let n = 0;
  const keys: string[] = [];
  const port = await serve(t, async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    keys.push(JSON.parse(raw).idempotencyKey);
    // The engine is reloading for the first two tries.
    if (++n <= 2) return res.writeHead(503, { "content-type": "application/json", [ENGINE_HEADER]: "1" }).end(JSON.stringify({ error: "closed" }));
    res.writeHead(200, { "content-type": "application/json", [ENGINE_HEADER]: "1" }).end(JSON.stringify({ status: "executed", output: null, text: "ok" }));
  });
  const result = await createClient({ url: `http://localhost:${port}/substation`, harness: "t" }).callTool("r1", "reply", { body: "hi" }, "toolu_1");
  assert.equal(result.status, "executed");
  assert.deepEqual(keys, ["toolu_1", "toolu_1", "toolu_1"]);
});

test("workLoop renews the lease while the model thinks, so a long run is not ended under it", async (t) => {
  const { engine, client, trigger } = await startEngine(t, { runTimeoutMs: 300 });
  await trigger();
  const stop = new AbortController();
  await workLoop(
    client,
    async () => {
      await new Promise((r) => setTimeout(r, 1500)); // five leases long, no tool calls
      stop.abort();
      return { outcome: "done", summary: "Thought for a while." };
    },
    { signal: stop.signal, log: () => {}, heartbeatMs: 50 },
  );
  const [run] = await engine.runs("comment:c1");
  assert.equal(run?.status, "done", run?.summary);
});
