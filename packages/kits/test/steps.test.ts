/** The workflowSteps kit through the real engine: one step at a time, people sign each off, an @agent comment hands it back. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { defineInteraction, type Principal, type ToolResult } from "@substation-ai/core";
import { createEngine, sqliteStorage } from "@substation-ai/engine";
import { workflowSteps, type Flow } from "../dist/index.js";

const sam: Principal = { kind: "human", id: "u_sam", name: "Sam" };
const lena: Principal = { kind: "human", id: "u_lena", name: "Lena" };
const flows: Flow[] = [];
const steps = workflowSteps(
  { get: (id) => flows.find((f) => f.id === id), list: () => flows, save: (f) => void flows.splice(flows.findIndex((x) => x.id === f.id) >>> 0, 1, f) },
  {
    steps: [
      { name: "intake", title: "Intake", fields: { company: "The customer's company", address: "Delivery address" } },
      { name: "offer", title: "Offer", ready: (s) => (s.data ? undefined : "Save the offer first.") },
    ],
    people: [{ id: "u_sam", name: "Sam" }, { id: "u_lena", name: "Lena" }],
    // Lena signs off offers too.
    signOff: (s, f) => (s.name === "offer" ? [f.ownerId, "u_lena"] : [f.ownerId]),
  },
);
const engine = createEngine({
  storage: sqliteStorage(":memory:"),
  claimWaitMs: 50,
  interactions: ["intake", "offer"].map((name) =>
    defineInteraction({ name: `steps.${name}`, trigger: steps.trigger(name), context: [steps.step], instructions: steps.instructions(name), tools: [steps.setField, steps.submitStep] }),
  ),
});
after(() => engine.close());

async function claim() {
  const pkg = (await engine.claim({ harness: "test" }))!;
  assert.ok(pkg, "a run is queued");
  let n = 0;
  const call = (tool: string, input: unknown): Promise<ToolResult> => engine.callTool(pkg.run.id, tool, { input, idempotencyKey: `${tool}#${++n}` });
  return { pkg, call };
}
const message = (r: ToolResult) => (r as { message: string }).message;

test("a step goes to the agent, then to people; signing it off hands the next step to the agent", async () => {
  const flow = await steps.start(engine, { title: "Desks for Nordlys", request: "20 desks to Oslo, please" }, sam);
  const { pkg, call } = await claim();
  const id = `${flow.id}-intake`;
  assert.equal(pkg.run.about, `step:${id}`);
  // The agent's changes are recorded on the flow too (the tools' `within`), so a page watches one artifact.
  const onFlow: string[] = [];
  const stop = engine.subscribe([`flow:${flow.id}`], (e) => onFlow.push(`${e.artifact} by ${e.actor.id}`));
  assert.equal((pkg.context.step as { request: string }).request, 'Work on the Intake step for "Desks for Nordlys".');

  assert.match(message(await call("set_field", { stepId: id, field: "phone", value: "1", source: "x" })), /No field "phone".*company, address/);
  assert.match(message(await call("set_field", { stepId: `${flow.id}-offer`, field: "company", value: "x", source: "x" })), /stepId "f_/);
  assert.equal((await call("set_field", { stepId: id, field: "company", value: "Nordlys AS", source: "email" })).status, "executed");
  assert.match(message(await call("submit_step", { stepId: id, summary: "Done" })), /address not set/);
  await call("set_field", { stepId: id, field: "address", value: null, source: "not in the request" });
  assert.equal((await call("submit_step", { stepId: id, summary: "Address missing." })).status, "executed");
  assert.match(message(await call("set_field", { stepId: id, field: "company", value: "y", source: "x" })), /already submitted/);
  stop();
  assert.ok(onFlow.includes(`step:${id} by agent`), onFlow.join("; "));
  await call("finish", { outcome: "done", summary: "ok" });

  const saved = flows.find((f) => f.id === flow.id)!;
  assert.equal(saved.steps[0]!.status, "review");
  assert.deepEqual(saved.comments.map((c) => [c.authorId, c.body]), [["agent", "Address missing."]]);
  await assert.rejects(steps.approve(engine, id, lena), /Lena does not sign off this step; Sam do/);
  await steps.approve(engine, id, sam);
  assert.deepEqual(flows.find((f) => f.id === flow.id)!.steps.map((s) => s.status), ["approved", "agent"]);

  // The next step's run sees the approved one.
  const next = await claim();
  assert.equal(next.pkg.run.about, `step:${flow.id}-offer`);
  assert.deepEqual((next.pkg.context.step as { earlierSteps: unknown[] }).earlierSteps, [{ step: "intake", title: "Intake", signedOffBy: ["Sam"], fields: { company: "Nordlys AS", address: null } }]);
  assert.match(message(await next.call("submit_step", { stepId: `${flow.id}-offer`, summary: "x" })), /Save the offer first/);
  await next.call("finish", { outcome: "done", summary: "stopped" });
  await assert.rejects(steps.comment(engine, id, "@agent change the company", sam), /already approved/);
});

test("a comment to the agent on a step in review hands it back with the comment: one that tags it, or any the app says is to the agent (toAgent)", async () => {
  const flow = await steps.start(engine, { title: "Chairs", request: "10 chairs" }, sam);
  const first = await claim();
  const id = `${flow.id}-intake`;
  for (const field of ["company", "address"]) await first.call("set_field", { stepId: id, field, value: "x", source: "mail" });
  await first.call("submit_step", { stepId: id, summary: "Filled." });
  await first.call("finish", { outcome: "done", summary: "ok" });

  await steps.comment(engine, id, "Looks right", sam); // no tag: no run
  assert.equal(await engine.claim({ harness: "test" }), null);
  await steps.comment(engine, id, "@agent the address is Storgata 1, Oslo", sam);
  assert.equal(flows.find((f) => f.id === flow.id)!.steps[0]!.status, "agent");
  await assert.rejects(steps.approve(engine, id, sam), /with the agent/);
  const again = await claim();
  assert.equal((again.pkg.context.step as { request: string }).request, "@agent the address is Storgata 1, Oslo");
  assert.equal((again.pkg.context.step as { comments: unknown[] }).comments.length, 3);

  await again.call("submit_step", { stepId: id, summary: "Which floor?" });
  await again.call("finish", { outcome: "done", summary: "ok" });
  await steps.comment(engine, id, "The second", sam, { toAgent: true });
  assert.equal(((await claim()).pkg.context.step as { request: string }).request, "The second");
});
