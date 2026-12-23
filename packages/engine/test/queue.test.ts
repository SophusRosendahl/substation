/** Several inputs: grouping, coalescing and one run at a time per group (docs/design.md, "Input and queueing"). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { defineInteraction, defineResolver, type LogEvent } from "@substation/core";
import { createEngine, sqliteStorage } from "../src/index.js";

const human = { kind: "human" as const, id: "u1", name: "Sam" };

function setup(group?: (e: LogEvent) => `${string}:${string}` | undefined) {
  const seen: number[][] = [];
  const inputs = defineResolver({ name: "inputs", resolve: ({ inputs }) => (seen.push(inputs.map((e) => e.seq)), inputs.length) });
  const mention = defineInteraction({
    name: "comment.mention",
    trigger: { on: "comment.created", ...(group ? { group } : {}) },
    context: [inputs],
    instructions: "Answer.",
    actions: [],
  });
  const engine = createEngine({ interactions: [mention], storage: sqliteStorage(":memory:"), claimWaitMs: 30 });
  const comment = (id: string, thread: string) =>
    engine.record({ artifact: `comment:${id}`, change: "created", actor: human, meta: { thread: `thread:${thread}` } });
  return { engine, comment, seen };
}

const byThread = (e: LogEvent) => e.meta?.thread as `${string}:${string}` | undefined;
const finish = (engine: ReturnType<typeof setup>["engine"], runId: string) =>
  engine.callTool(runId, "finish", { input: { outcome: "done", summary: "ok" }, idempotencyKey: "f" });

test("events of one group that arrive before the run starts become one run with several inputs", async () => {
  const { engine, comment, seen } = setup(byThread);
  const first = await comment("c1", "t1");
  const second = await comment("c2", "t1");
  await comment("c3", "t2");
  const pkg = await engine.claim({ harness: "h" });
  assert.ok(pkg);
  assert.deepEqual(pkg.inputs.map((e) => e.seq), [first.seq, second.seq]);
  assert.deepEqual(seen.at(-1), [first.seq, second.seq], "resolvers get every input");
  assert.match(pkg.prompt.user, /2 events, oldest first\. Handle all of them in this run\./);
  assert.match(pkg.prompt.user, /comment:c1[\s\S]*comment:c2/);
  const other = await engine.claim({ harness: "h" });
  assert.equal(other?.inputs.length, 1, "another thread is another run");
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.group, "thread:t1");
});

test("a group runs one at a time: input that arrives during a run waits for it, then goes together", async () => {
  const { engine, comment } = setup(byThread);
  await comment("c1", "t1");
  const running = (await engine.claim({ harness: "h" }))!;
  const c2 = await comment("c2", "t1");
  const c3 = await comment("c3", "t1");
  assert.equal(await engine.claim({ harness: "h" }), null, "the group is busy");
  await finish(engine, running.run.id);
  const next = await engine.claim({ harness: "h" });
  assert.deepEqual(next?.inputs.map((e) => e.seq), [c2.seq, c3.seq]);
});

test("a waiting claim gets the group's next run as soon as the active one ends", async () => {
  const { engine, comment } = setup(byThread);
  await comment("c1", "t1");
  const running = (await engine.claim({ harness: "h" }))!;
  await comment("c2", "t1");
  const waiting = engine.claim({ harness: "h" });
  await finish(engine, running.run.id);
  assert.equal((await waiting)?.inputs.length, 1);
});

test("without a group every event gets its own run, and runs of different events can run at once", async () => {
  const { engine, comment } = setup();
  await comment("c1", "t1");
  await comment("c2", "t1");
  const a = await engine.claim({ harness: "h" });
  const b = await engine.claim({ harness: "h" });
  assert.equal(a?.inputs.length, 1);
  assert.equal(b?.inputs.length, 1);
  assert.notEqual(a?.run.id, b?.run.id);
});

test("a run takes at most 10 inputs; the 11th starts the next run of the group", async () => {
  const { engine, comment } = setup(byThread);
  for (let i = 1; i <= 11; i++) await comment(`c${i}`, "t1");
  const first = (await engine.claim({ harness: "h" }))!;
  assert.equal(first.inputs.length, 10);
  await finish(engine, first.run.id);
  assert.equal((await engine.claim({ harness: "h" }))?.inputs.length, 1);
});

test("the claim's ask slot: no request_approval, the prompt names the harness's tool, and the prompt is recorded", async () => {
  const { engine, comment } = setup();
  await comment("c1", "t1");
  await comment("c2", "t1");
  const pi = (await engine.claim({ harness: "pi" }))!;
  assert.ok(pi.tools.some((t) => t.name === "request_approval"));
  const claude = (await engine.claim({ harness: "claude", ask: "AskUserQuestion" }))!;
  assert.ok(!claude.tools.some((t) => t.name === "request_approval"));
  assert.match(claude.prompt.system, /ask with AskUserQuestion/);
  const { detail } = await engine.run(claude.run.id);
  const prompt = detail.find((d) => d.kind === "prompt");
  assert.ok(prompt && prompt.kind === "prompt");
  assert.equal(prompt.system, claude.prompt.system);
  assert.equal(prompt.user, claude.prompt.user);
  assert.deepEqual(prompt.tools, claude.tools.map((t) => t.name));
  await assert.rejects(engine.claim({ harness: "x", ask: "two words" }), /ask must be the name of the harness's own "ask the user" tool/);
});

test("every tool result carries the text the model sees", async () => {
  const { engine, comment } = setup();
  await comment("c1", "t1");
  const pkg = (await engine.claim({ harness: "h" }))!;
  const denied = await engine.callTool(pkg.run.id, "nope", { input: {}, idempotencyKey: "a" });
  assert.equal(denied.status, "denied");
  assert.match(denied.text, /^Denied: Tool "nope" is not available/);
  const again = await engine.callTool(pkg.run.id, "nope", { input: {}, idempotencyKey: "a" });
  assert.equal(again.text, denied.text, "a retry returns the same text");
  const done = await finish(engine, pkg.run.id);
  assert.equal(done.text, JSON.stringify({ status: "done" }));
});

test("a claim that looks for work while a run is queued does not sleep through its wake-up", async () => {
  const base = sqliteStorage(":memory:");
  let engine: ReturnType<typeof createEngine> | undefined;
  let raced = false;
  // The first look finds nothing; the event lands (and wakes claimers) before the claim starts waiting.
  const storage: typeof base = {
    ...base,
    claimRun: async (...args: Parameters<typeof base.claimRun>) => {
      const run = await base.claimRun(...args);
      if (!raced) {
        raced = true;
        await engine!.record({ artifact: "comment:c1", change: "created", actor: human });
      }
      return run;
    },
  };
  const mention = defineInteraction({ name: "comment.mention", trigger: { on: "comment.created" }, context: [], instructions: "Answer.", actions: [] });
  engine = createEngine({ interactions: [mention], storage, claimWaitMs: 5_000 });
  const started = Date.now();
  const pkg = await engine.claim({ harness: "test" });
  assert.ok(pkg, "the claim should get the run queued while it looked");
  assert.ok(Date.now() - started < 1_000, `the claim slept through the wake-up (${Date.now() - started} ms)`);
  await engine.close();
});
