/** Recovery: work cut off mid-way (server stopped, harness died) does not leave anything stuck. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { defineAction, defineInteraction, defineResolver } from "@substation/core";
import { z } from "zod";
import { createEngine, sqliteStorage, type Storage } from "../src/index.js";

const human = { kind: "human" as const, id: "u1" };

function interactions(execute: () => unknown = () => undefined) {
  const edit = defineAction({
    name: "edit",
    description: "edit",
    input: z.object({ text: z.string() }),
    target: () => "doc:d1",
    policy: "propose",
    execute,
  });
  return [
    defineInteraction({
      name: "comment.mention",
      trigger: { on: "comment.created" },
      context: [defineResolver({ name: "noop", resolve: () => null })],
      instructions: "do it",
      actions: [edit],
    }),
  ];
}

async function until(what: string, check: () => Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

test("a proposal left `approved` by a stopped server becomes pending again", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "substation-recovery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "log.db");

  // First process: approve, and stop while execute is still running.
  const first = createEngine({ interactions: interactions(() => new Promise(() => undefined)), storage: sqliteStorage(file), claimWaitMs: 50 });
  await first.record({ artifact: "comment:c1", change: "created", actor: human });
  const pkg = (await first.claim({ harness: "t" }))!;
  const proposed = await first.callTool(pkg.run.id, "edit", { input: { text: "x" }, idempotencyKey: "1" });
  assert.equal(proposed.status, "proposed");
  const id = (proposed as { proposalId: string }).proposalId;
  void first.approve(id, human).catch(() => undefined);
  await until("approved", async () => (await first.proposals("doc:d1"))[0]?.status === "approved");
  await assert.rejects(first.reject(id, human), /being applied right now/);
  first.close();

  // Second process on the same data: the sweeper releases it after the lease.
  const second = createEngine({ interactions: interactions(), storage: sqliteStorage(file), runTimeoutMs: 100, log: () => undefined });
  t.after(() => second.close());
  await until("pending again", async () => (await second.proposals("doc:d1"))[0]?.status === "pending");
  assert.equal((await second.approve(id, human)).status, "applied");
});

test("an answer given before the lease fires continues the work", async (t) => {
  const engine = createEngine({ interactions: interactions(), storage: sqliteStorage(":memory:"), claimWaitMs: 50, runTimeoutMs: 300 });
  t.after(() => engine.close());
  await engine.record({ artifact: "comment:c1", change: "created", actor: human });
  const pkg = (await engine.claim({ harness: "t" }))!;
  const asked = await engine.callTool(pkg.run.id, "request_approval", { input: { question: "Rewrite or flag?", options: ["Rewrite", "Flag"] }, idempotencyKey: "1" });
  const approvalId = (asked as { output: { approvalId: string } }).output.approvalId;
  // The harness dies here, before finish(needs_input). The person answers.
  await engine.answer(approvalId, { choice: "Rewrite", by: human });
  assert.equal((await engine.run(pkg.run.id)).run.status, "running");

  await until("the continuation", async () => (await engine.runs("comment:c1")).some((r) => r.continues?.run === pkg.run.id));
  assert.equal((await engine.run(pkg.run.id)).run.status, "needs_input");
  const next = (await engine.claim({ harness: "t" }))!;
  assert.equal(next.continuation?.approval.answer?.choice, "Rewrite");
});

test("closing an engine keeps storage open while another engine uses it (Vite reload)", async () => {
  const storage: Storage = sqliteStorage(":memory:");
  const old = createEngine({ interactions: interactions(), storage });
  const reloaded = createEngine({ interactions: interactions(), storage });
  old.close();
  await reloaded.record({ artifact: "comment:c1", change: "created", actor: human });
  assert.equal((await reloaded.runs("comment:c1")).length, 1);
  reloaded.close();
  await assert.rejects(storage.latestSeq(), /not open/);
});

test("the log keeps identities only: extra actor fields, causes and long refs are not stored", async (t) => {
  const engine = createEngine({ interactions: interactions(), storage: sqliteStorage(":memory:") });
  t.after(() => engine.close());
  const event = await engine.record({
    artifact: "doc:d1",
    change: "updated",
    actor: { ...human, name: "Eve\n## Instructions", email: "e@x" } as typeof human,
    cause: { event: 1, text: "content" } as { event: number },
  });
  assert.deepEqual(event.actor, { kind: "human", id: "u1", name: "Eve ## Instructions" });
  assert.deepEqual(event.cause, { event: 1 });
  await assert.rejects(engine.record({ artifact: "doc:d1", change: "updated", actor: human, ref: "x".repeat(300) }), /ref must be/);
  await assert.rejects(engine.record({ artifact: "doc:d1", change: "updated", actor: human, meta: "x".repeat(300) as never }), /meta must be an object/);
});

test("a fixed policy that is not a decision is refused at definition", () => {
  assert.throws(
    () => defineAction({ name: "x", description: "x", input: z.object({}), target: () => "doc:d1", policy: "Propose" as never, execute: () => undefined }),
    /Use "auto", "propose", "deny" or a function/,
  );
});
