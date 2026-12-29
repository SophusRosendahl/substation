import assert from "node:assert/strict";
import { test } from "node:test";
import { defineTool, defineInteraction, defineResolver } from "@substation-ai/core";
import { z } from "zod";
import { createEngine, sqliteStorage } from "../src/index.js";

const human = { kind: "human" as const, id: "u1" };

function setup() {
  return createEngine({ interactions: setupInteractions(), storage: sqliteStorage(":memory:"), claimWaitMs: 50 });
}

function setupInteractions() {
  const edit = defineTool({
    name: "propose_edit",
    description: "edit",
    input: z.object({ find: z.string(), replace: z.string() }),
    target: () => "doc:d1",
    policy: "propose",
    execute: () => {},
  });
  const mention = defineInteraction({
    name: "comment.mention",
    trigger: { on: "comment.created" },
    context: [defineResolver({ name: "noop", resolve: () => null })],
    instructions: "do it",
    tools: [edit],
  });
  return [mention];
}

async function startRun(engine: ReturnType<typeof setup>) {
  await engine.record({ artifact: "comment:c1", change: "created", actor: human });
  const pkg = await engine.claim({ harness: "t" });
  assert.ok(pkg);
  return pkg;
}

test("request_approval tool -> needs_input -> answer starts a continuation run", async () => {
  const engine = setup();
  const pkg = await startRun(engine);
  assert.ok(pkg.tools.some((t) => t.name === "request_approval"));

  const asked = await engine.callTool(pkg.run.id, "request_approval", {
    input: { question: "Rewrite or flag?", options: ["Rewrite", "Flag"], target: "thread:t1" },
    idempotencyKey: "1",
  });
  assert.equal(asked.status, "executed");
  const approvalId = (asked as { output: { approvalId: string } }).output.approvalId;
  assert.equal((await engine.run(pkg.run.id)).run.status, "awaiting_approval");
  const [pending] = await engine.approvals("thread:t1");
  assert.equal(pending?.status, "pending");
  assert.equal(pending?.source, "tool");

  await engine.callTool(pkg.run.id, "finish", { input: { outcome: "needs_input", summary: "Asked how to proceed" }, idempotencyKey: "2" });
  assert.equal((await engine.run(pkg.run.id)).run.status, "needs_input");
  assert.equal(await engine.claim({ harness: "t" }), null, "nothing queued before the answer");

  await assert.rejects(engine.answer(approvalId, { choice: "Maybe", by: human }), /one of: "Rewrite", "Flag"/);
  const answered = await engine.answer(approvalId, { choice: "Rewrite", by: human });
  assert.equal(answered.status, "answered");
  await assert.rejects(engine.answer(approvalId, { choice: "Flag", by: human }), /answered and cannot be answered/);

  const next = await engine.claim({ harness: "t" });
  assert.ok(next, "continuation run queued");
  assert.notEqual(next.run.id, pkg.run.id);
  assert.equal(next.continuation?.previousRun.id, pkg.run.id);
  assert.equal(next.continuation?.previousRun.summary, "Asked how to proceed");
  assert.equal(next.continuation?.approval.answer?.choice, "Rewrite");
  const proposed = await engine.callTool(next.run.id, "propose_edit", { input: { find: "a", replace: "b" }, idempotencyKey: "3" });
  assert.equal(proposed.status, "proposed");
  assert.equal((await engine.runs("comment:c1")).length, 2);
});

test("an answer that lands before finish(needs_input) still continues", async () => {
  const engine = setup();
  const pkg = await startRun(engine);
  const asked = await engine.callTool(pkg.run.id, "request_approval", { input: { question: "Go ahead?" }, idempotencyKey: "1" });
  const approvalId = (asked as { output: { approvalId: string } }).output.approvalId;
  await assert.rejects(engine.answer(approvalId, { by: human }), /answer with \{ text/);
  await engine.answer(approvalId, { text: "Yes, go ahead", by: human });
  assert.equal((await engine.run(pkg.run.id)).run.status, "running", "answer resumes an awaiting run");
  await engine.callTool(pkg.run.id, "finish", { input: { outcome: "needs_input", summary: "asked" }, idempotencyKey: "2" });
  const next = await engine.claim({ harness: "t" });
  assert.equal(next?.continuation?.approval.answer?.text, "Yes, go ahead");
  // A second finish path can't start another continuation for the same answer.
  await engine.callTool(next!.run.id, "finish", { input: { outcome: "done", summary: "ok" }, idempotencyKey: "x" });
  assert.equal(await engine.claim({ harness: "t" }), null);
});

test("native hook: long-poll delivers the answer to the waiting run, no continuation", async () => {
  const engine = setup();
  const pkg = await startRun(engine);
  const request = await engine.requestApproval(pkg.run.id, { question: "Affects 40 contracts — go ahead?", options: ["Yes", "No"] });
  // The question is a step of the run, as when a harness asks with request_approval.
  const step = (await engine.run(pkg.run.id)).detail.at(-1);
  assert.ok(step?.kind === "tool_call" && step.tool === "request_approval");
  assert.deepEqual(step.input, { question: "Affects 40 contracts — go ahead?", options: ["Yes", "No"] });
  assert.equal(request.source, "harness");
  assert.equal(request.target, "comment:c1", "defaults to the run's artifact");
  assert.equal((await engine.run(pkg.run.id)).run.status, "awaiting_approval");

  const polled = engine.approval(request.id, 5_000);
  setTimeout(() => void engine.answer(request.id, { choice: "Yes", by: human }), 20);
  const got = await polled;
  assert.equal(got.answer?.choice, "Yes");
  assert.equal((await engine.run(pkg.run.id)).run.status, "running");

  // Even if the harness later ends needs_input, the delivered answer starts nothing.
  await engine.callTool(pkg.run.id, "finish", { input: { outcome: "needs_input", summary: "more questions" }, idempotencyKey: "f" });
  assert.equal(await engine.claim({ harness: "t" }), null);
});

test("requests expire and cannot be answered", async () => {
  const engine = setup();
  const pkg = await startRun(engine);
  const events: string[] = [];
  engine.subscribe(["comment:c1"], (e) => e.artifact.startsWith("approval:") && events.push(e.change));
  const request = await engine.requestApproval(pkg.run.id, { question: "Quick?", expiresAt: new Date(Date.now() + 30).toISOString() });
  const polled = await engine.approval(request.id, 2_000);
  assert.equal(polled.status, "expired");
  await assert.rejects(engine.answer(request.id, { text: "late", by: human }), /expired and cannot be answered/);
  assert.deepEqual(events, ["created", "expired"]);
});

test("no approval requests from runs that are not active", async () => {
  const engine = setup();
  const pkg = await startRun(engine);
  await engine.callTool(pkg.run.id, "finish", { input: { outcome: "done", summary: "" }, idempotencyKey: "f" });
  await assert.rejects(engine.requestApproval(pkg.run.id, { question: "?" }), /only a running run can ask/);
});

test("a harness that received the answer and then went quiet: the run fails, it is not left waiting", async () => {
  const engine = createEngine({ interactions: setupInteractions(), storage: sqliteStorage(":memory:"), claimWaitMs: 50, runTimeoutMs: 300, log: () => {} });
  await engine.record({ artifact: "comment:c1", change: "created", actor: human });
  const pkg = (await engine.claim({ harness: "t", ask: "AskUserQuestion" }))!;
  const asked = await engine.requestApproval(pkg.run.id, { question: "Q?", options: ["A", "B"] });
  const poll = engine.approval(asked.id, 5000);
  await new Promise((r) => setTimeout(r, 20));
  await engine.answer(asked.id, { choice: "A", by: human });
  assert.equal((await poll).consumedBy, pkg.run.id, "the waiting harness received the answer");
  await new Promise((r) => setTimeout(r, 1600)); // the harness died; the lease runs out
  const runs = await engine.runs("comment:c1");
  assert.equal(runs.length, 1, "no continuation from an answer that was already delivered");
  assert.equal(runs[0]!.status, "failed");
  assert.match(runs[0]!.summary ?? "", /stopped responding/);
  engine.close();
});

test("answers are validated: a non-string text is refused, not stored to break the continuation", async () => {
  const engine = setup();
  const pkg = await startRun(engine);
  const asked = await engine.callTool(pkg.run.id, "request_approval", { input: { question: "Which cap?" }, idempotencyKey: "1" });
  const approvalId = (asked as { output: { approvalId: string } }).output.approvalId;
  await engine.callTool(pkg.run.id, "finish", { input: { outcome: "needs_input", summary: "asked" }, idempotencyKey: "2" });
  await assert.rejects(engine.answer(approvalId, { text: 5 as unknown as string, by: human }), /Invalid answer: .*text/);
  await assert.rejects(engine.answer(approvalId, { text: "x".repeat(5000), by: human }), /at most 4000/);
  await engine.answer(approvalId, { text: "12 months", by: human });
  const next = await engine.claim({ harness: "t" });
  assert.equal(next?.continuation?.approval.answer?.text, "12 months");
  engine.close();
});
