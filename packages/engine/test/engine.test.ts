import assert from "node:assert/strict";
import { test } from "node:test";
import { defineTool, defineInteraction, defineResolver, StaleError } from "@substation-ai/core";
import { z } from "zod";
import { createEngine, sqliteStorage } from "../src/index.js";

function setup() {
  let text = "Liability is capped at 2x fees.";
  const edit = defineTool({
    name: "propose_edit",
    description: "edit",
    input: z.object({ find: z.string(), replace: z.string(), rationale: z.string() }),
    target: () => "doc:d1",
    label: ({ find, replace }) => `${find} → ${replace}`,
    policy: "propose",
    execute: ({ find, replace }) => {
      if (!text.includes(find)) throw new StaleError("quote gone");
      text = text.replace(find, replace);
    },
  });
  const hidden = defineTool({ name: "nuke", description: "", input: z.object({}), target: () => "doc:d1", policy: "deny", execute: () => {} });
  const doc = defineResolver({ name: "doc", resolve: () => ({ text }) });
  const mention = defineInteraction({
    name: "comment.mention",
    trigger: { on: "comment.created", when: (e) => e.meta?.mentionsAgent === true },
    context: [doc],
    instructions: "do it",
    tools: [edit, hidden],
  });
  const engine = createEngine({ interactions: [mention], storage: sqliteStorage(":memory:"), claimWaitMs: 50 });
  return { engine, getText: () => text, setText: (t: string) => (text = t) };
}

const human = { kind: "human" as const, id: "u1" };

test("comment -> run -> proposal -> approve applies", async () => {
  const { engine, getText } = setup();
  const seen: string[] = [];
  engine.subscribe(["doc:d1"], (e) => seen.push(`${e.artifact} ${e.change} ${e.meta?.status ?? ""}`.trim()));

  await engine.record({ artifact: "comment:c1", change: "created", actor: human, meta: { mentionsAgent: false } });
  assert.equal(await engine.claim({ harness: "t" }), null, "no run without mention");

  await engine.record({ artifact: "comment:c2", change: "created", actor: human, meta: { mentionsAgent: true }, idempotencyKey: "k" });
  await engine.record({ artifact: "comment:c2", change: "created", actor: human, meta: { mentionsAgent: true }, idempotencyKey: "k" });
  const pkg = await engine.claim({ harness: "t" });
  assert.ok(pkg);
  assert.equal(await engine.claim({ harness: "t" }), null, "idempotent record queues one run");
  assert.deepEqual(pkg.context, { doc: { text: getText() } });
  assert.deepEqual(pkg.tools.map((t) => t.name), ["propose_edit", "report_progress", "finish", "request_approval"]);
  assert.equal(pkg.onBehalfOf.id, "u1");

  const denied = await engine.callTool(pkg.run.id, "nuke", { input: {}, idempotencyKey: "a" });
  assert.equal(denied.status, "denied");
  const bad = await engine.callTool(pkg.run.id, "propose_edit", { input: { find: 1 }, idempotencyKey: "b" });
  assert.equal(bad.status, "error");

  const input = { find: "2x", replace: "1x", rationale: "playbook says 1x" };
  const r1 = await engine.callTool(pkg.run.id, "propose_edit", { input, idempotencyKey: "c" });
  const r2 = await engine.callTool(pkg.run.id, "propose_edit", { input, idempotencyKey: "c" });
  assert.equal(r1.status, "proposed");
  assert.deepEqual(r1, r2, "tool idempotency");
  assert.equal((await engine.proposals("doc:d1")).length, 1);
  // The tool's label is stored with the call, for the UI; a call with invalid input has none.
  const calls = (await engine.run(pkg.run.id)).detail.filter((d) => d.kind === "tool_call" && d.tool === "propose_edit");
  assert.deepEqual(calls.map((d) => (d.kind === "tool_call" ? d.label : null)), [undefined, "2x → 1x"]);

  await engine.callTool(pkg.run.id, "report_progress", { input: { message: "Reading playbook…" }, idempotencyKey: "d" });
  const [view] = await engine.runs("comment:c2");
  assert.equal(view?.progress, "Reading playbook…");
  await engine.callTool(pkg.run.id, "finish", { input: { outcome: "done", summary: "ok" }, idempotencyKey: "e" });
  assert.equal((await engine.run(pkg.run.id)).run.status, "done");

  assert.equal(getText(), "Liability is capped at 2x fees.", "propose does not apply");
  const applied = await engine.approve(r1.status === "proposed" ? r1.proposalId : "", human);
  assert.equal(applied.status, "applied");
  assert.equal(getText(), "Liability is capped at 1x fees.");
  assert.ok(seen.includes("proposal:" + applied.id + " created pending"));
  assert.ok(seen.includes("doc:d1 updated"));
  await assert.rejects(engine.approve(applied.id, human), /only pending/);
});

test("approval of a stale quote marks the proposal stale", async () => {
  const { engine, setText } = setup();
  await engine.record({ artifact: "comment:c1", change: "created", actor: human, meta: { mentionsAgent: true } });
  const pkg = (await engine.claim({ harness: "t" }))!;
  const r = await engine.callTool(pkg.run.id, "propose_edit", { input: { find: "2x", replace: "1x", rationale: "" }, idempotencyKey: "x" });
  setText("Someone rewrote this.");
  const p = await engine.approve(r.status === "proposed" ? r.proposalId : "", human);
  assert.equal(p.status, "stale");
});

test("agent events never trigger runs; claim long-polls", async () => {
  const { engine } = setup();
  await engine.record({ artifact: "comment:c1", change: "created", actor: { kind: "agent", id: "agent" }, meta: { mentionsAgent: true } });
  const pending = engine.claim({ harness: "t" });
  setTimeout(() => engine.record({ artifact: "comment:c9", change: "created", actor: human, meta: { mentionsAgent: true } }), 10);
  const pkg = await pending;
  assert.ok(pkg, "claim woke up on record");
});

test("record refuses an actor kind it does not know", async () => {
  const { engine } = setup();
  try {
    await assert.rejects(engine.record({ artifact: "comment:x", change: "created", actor: { kind: "user" as "human", id: "u1" } }), /actor\.kind must be "human", "agent" or "system"/);
  } finally {
    await engine.close();
  }
});

test("an idempotency key replays the same call, and refuses a different call under it", async () => {
  const { engine } = setup();
  await engine.record({ artifact: "comment:c1", change: "created", actor: human, meta: { mentionsAgent: true } });
  const pkg = (await engine.claim({ harness: "t" }))!;
  const input = { find: "2x fees", replace: "12 months' fees", rationale: "playbook" };
  const first = await engine.callTool(pkg.run.id, "propose_edit", { input, idempotencyKey: "call_1" });
  assert.equal(first.status, "proposed");
  // Same call, keys in another order: a retry. Same result, no second proposal.
  const retry = await engine.callTool(pkg.run.id, "propose_edit", { input: { rationale: "playbook", replace: "12 months' fees", find: "2x fees" }, idempotencyKey: "call_1" });
  assert.deepEqual(retry, first);
  assert.equal((await engine.proposals("doc:d1")).length, 1);
  const other = await engine.callTool(pkg.run.id, "propose_edit", { input: { ...input, replace: "3x fees" }, idempotencyKey: "call_1" });
  assert.equal(other.status, "error");
  assert.match(other.text, /already used in this run for a different call .*tool call id/);
  engine.close();
});

test("a change no interaction is on: a near miss or a tagged agent is said once, other changes are not", async () => {
  const lines: string[] = [];
  const engine = createEngine({
    interactions: [defineInteraction({ name: "case.reply", trigger: { on: "case.replyed" }, context: [], instructions: "", tools: [] })],
    storage: sqliteStorage(":memory:"),
    log: (line) => lines.push(line),
  });
  const by = { kind: "human", id: "u_1" } as const;
  for (let i = 0; i < 2; i++) await engine.record({ artifact: "case:1", change: "replied", actor: by });
  await engine.record({ artifact: "case:1", change: "archived", actor: by });
  await engine.record({ artifact: "order:1", change: "commented", actor: by, meta: { mentionsAgent: true } });
  engine.close();
  assert.equal(lines.length, 2, lines.join("\n"));
  assert.match(lines[0]!, /"case\.replied" was recorded, but no interaction is on it.*Did you mean "case\.replyed" \(interaction "case\.reply"\)\?/);
  assert.match(lines[1]!, /"order\.commented" was recorded.*Interactions are on: "case\.replyed"\./);
});

test("defineTool refuses an async policy, which would deny every call", () => {
  const policy = (async () => ({ decision: "auto" })) as never;
  assert.throws(() => defineTool({ name: "do_it", description: "d", input: z.object({}), target: () => "case:1", policy, execute: () => 1 }), /policy of tool "do_it" is an async function.*Make it a plain function/);
});
