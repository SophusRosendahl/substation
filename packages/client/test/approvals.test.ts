import assert from "node:assert/strict";
import { test } from "node:test";
import { claimedRun, human } from "./setup.js";

test("requestApproval returns the answer from the long-poll", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  const pending = client.requestApproval(pkg.run.id, { question: "Go ahead?", options: ["Yes", "No"], timeoutMs: 5_000 });
  setTimeout(async () => {
    const [request] = await engine.approvals("comment:c1");
    await engine.answer(request!.id, { choice: "Yes", by: human });
  }, 50);
  const outcome = await pending;
  assert.ok("answer" in outcome);
  assert.equal(outcome.answer.choice, "Yes");
});

test("requestApproval times out, the request stays pending, and a later answer continues the run", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  const outcome = await client.requestApproval(pkg.run.id, { question: "Go ahead?", timeoutMs: 100 });
  assert.ok("timedOut" in outcome);
  assert.equal(outcome.approval.status, "pending");
  // The adapter's job on timeout:
  await client.callTool(pkg.run.id, "finish", { outcome: "needs_input", summary: "No answer yet" }, "t1");
  await engine.answer(outcome.approval.id, { text: "Yes", by: human });
  const next = await client.claim();
  assert.equal(next?.continuation?.approval.answer?.text, "Yes");
});
