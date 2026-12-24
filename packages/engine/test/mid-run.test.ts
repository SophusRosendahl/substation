/** Mid-run input: a harness that claims with midRun gets new input of its group in the same run (docs/design.md, "Input and queueing"). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { defineInteraction, defineResolver, type LogEvent } from "@substation-ai/core";
import { createEngine, sqliteStorage } from "../src/index.js";

const human = { kind: "human" as const, id: "u1", name: "Sam" };

function setup() {
  const inputs = defineResolver({ name: "inputs", resolve: ({ inputs }) => inputs.map((e) => e.artifact), render: (v: string[]) => v.join(", ") });
  const people = defineResolver({ name: "people", resolve: () => "Sam, Alex" });
  const mention = defineInteraction({
    name: "comment.mention",
    trigger: { on: "comment.created", group: (e: LogEvent) => e.meta?.thread as `${string}:${string}` },
    context: [inputs, people],
    instructions: "Answer.",
    tools: [],
  });
  const engine = createEngine({ interactions: [mention], storage: sqliteStorage(":memory:"), claimWaitMs: 30 });
  const comment = (id: string, thread = "t1") =>
    engine.record({ artifact: `comment:${id}`, change: "created", actor: human, meta: { thread: `thread:${thread}` } });
  const finish = (runId: string, key: string, outcome: "done" | "failed" | "needs_input" = "done") =>
    engine.callTool(runId, "finish", { input: { outcome, summary: "ok" }, idempotencyKey: key });
  return { engine, comment, finish };
}

test("new input joins the running run, reaches the agent when it calls finish, and the run carries on", async () => {
  const { engine, comment, finish } = setup();
  try {
    const c1 = await comment("c1");
    const pkg = (await engine.claim({ harness: "h", midRun: true }))!;
    const c2 = await comment("c2");
    assert.equal(await engine.claim({ harness: "h", midRun: true }), null, "no second run for the group");
    assert.deepEqual((await engine.run(pkg.run.id)).run.pending, [c2.seq]);

    const refused = await finish(pkg.run.id, "f1");
    assert.equal(refused.status, "error");
    assert.equal(refused.status === "error" && refused.code, "new_input");
    assert.match(refused.text, /^Not finished: a new event arrived while you worked\. Handle it in this run too, then call finish again\./);
    assert.match(refused.text, /## New input\n- .* · Sam \(human\) · comment\.created · comment:c2/);
    assert.match(refused.text, /### inputs\ncomment:c1, comment:c2/, "the section that changed, rendered again");
    assert.doesNotMatch(refused.text, /### people/, "unchanged sections are left out");

    const { run } = await engine.run(pkg.run.id);
    assert.deepEqual(run.inputs, [c1.seq, c2.seq]);
    assert.equal(run.pending, undefined);
    assert.equal((await finish(pkg.run.id, "f2")).status, "executed");
    assert.equal((await engine.run(pkg.run.id)).run.status, "done");
  } finally {
    engine.close();
  }
});

test("a harness without midRun keeps the next-run behaviour", async () => {
  const { engine, comment, finish } = setup();
  try {
    await comment("c1");
    const pkg = (await engine.claim({ harness: "h" }))!;
    const c2 = await comment("c2");
    assert.equal((await finish(pkg.run.id, "f1")).status, "executed");
    const next = await engine.claim({ harness: "h" });
    assert.deepEqual(next?.inputs.map((e) => e.seq), [c2.seq]);
  } finally {
    engine.close();
  }
});

test("input the agent never saw goes to the next run when the run ends another way", async () => {
  for (const outcome of ["failed", "needs_input"] as const) {
    const { engine, comment, finish } = setup();
    try {
      await comment("c1");
      const pkg = (await engine.claim({ harness: "h", midRun: true }))!;
      const c2 = await comment("c2");
      const c3 = await comment("c3");
      // needs_input ends a run that asked something: without a question it is refused.
      if (outcome === "needs_input") {
        assert.match((await finish(pkg.run.id, "f0", outcome) as { message: string }).message, /needs an open question/);
        await engine.callTool(pkg.run.id, "request_approval", { input: { question: "Which one?" }, idempotencyKey: "q1" });
      }
      assert.equal((await finish(pkg.run.id, "f1", outcome)).status, "executed", `${outcome} is not refused`);
      const next = await engine.claim({ harness: "h", midRun: true });
      assert.deepEqual(next?.inputs.map((e) => e.seq), [c2.seq, c3.seq], outcome);
      assert.match(next!.prompt.user, /2 events, oldest first/);
    } finally {
      engine.close();
    }
  }
});

test("a retried finish gets the same answer; other groups are not affected", async () => {
  const { engine, comment, finish } = setup();
  try {
    await comment("c1");
    const pkg = (await engine.claim({ harness: "h", midRun: true }))!;
    await comment("c2");
    await comment("x1", "t2");
    const first = await finish(pkg.run.id, "f1");
    const again = await finish(pkg.run.id, "f1");
    assert.deepEqual(again, first);
    const other = await engine.claim({ harness: "h", midRun: true });
    assert.equal(other?.inputs.length, 1, "another thread starts its own run");
  } finally {
    engine.close();
  }
});

test("midRun must be a boolean", async () => {
  const { engine } = setup();
  try {
    await assert.rejects(engine.claim({ harness: "h", midRun: "yes" as unknown as boolean }), /midRun must be true/);
  } finally {
    engine.close();
  }
});
