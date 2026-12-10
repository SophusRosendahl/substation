import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { defineInteraction } from "@agentos/core";
import { createEngine, createHandler, sqliteStorage } from "@agentos/engine";
import { createClient } from "../src/index.js";

async function harness() {
  const engine = createEngine({
    interactions: [defineInteraction({ name: "mention", trigger: { on: "comment.created" }, context: [], instructions: "", actions: [] })],
    storage: sqliteStorage(":memory:"),
    claimWaitMs: 50,
  });
  const server = createServer(createHandler(engine)).listen(0);
  await new Promise((r) => server.once("listening", r));
  const client = createClient({ url: `http://localhost:${(server.address() as AddressInfo).port}/agentos`, harness: "test" });
  await engine.record({ artifact: "comment:c1", change: "created", actor: { kind: "human", id: "u1" } });
  const pkg = (await client.claim())!;
  return { engine, client, pkg, close: () => server.close() };
}

test("requestApproval returns the answer from the long-poll", async () => {
  const { engine, client, pkg, close } = await harness();
  const pending = client.requestApproval(pkg.run.id, { question: "Go ahead?", options: ["Yes", "No"], timeoutMs: 5_000 });
  setTimeout(async () => {
    const [request] = await engine.approvals("comment:c1");
    await engine.answer(request!.id, { choice: "Yes", by: { kind: "human", id: "u1" } });
  }, 50);
  const outcome = await pending;
  assert.ok("answer" in outcome);
  assert.equal(outcome.answer.choice, "Yes");
  close();
});

test("requestApproval times out, the request stays pending, and a later answer continues the run", async () => {
  const { engine, client, pkg, close } = await harness();
  const outcome = await client.requestApproval(pkg.run.id, { question: "Go ahead?", timeoutMs: 100 });
  assert.ok("timedOut" in outcome);
  assert.equal(outcome.approval.status, "pending");
  // The adapter's job on timeout:
  await client.callTool(pkg.run.id, "finish", { outcome: "needs_input", summary: "No answer yet" }, "t1");
  await engine.answer(outcome.approval.id, { text: "Yes", by: { kind: "human", id: "u1" } });
  const next = await client.claim();
  assert.equal(next?.continuation?.approval.answer?.text, "Yes");
  close();
});
