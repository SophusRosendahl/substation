/**
 * The quotes demo's agent side on a real engine: a new quote hands its first
 * step (intake) to the agent, which fills the fields and sends the step for
 * sign-off; the next step waits until the owner has signed.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

// The app keeps its data in SQLite files: give the test its own folder, before the app loads.
const data = (process.env.SUBSTATION_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "substation-quotes-")));
const { station: agentOs } = await import("../agent/station.js");
const { quotes } = await import("../agent/tools.js");
const { flows } = await import("../server/db.js");
const { exampleRequest } = await import("../server/seed.js");
const engine = agentOs.engine;
after(async () => {
  await agentOs.stop();
  rmSync(data, { recursive: true, force: true });
});

const sam = { kind: "human", id: "u_sam", name: "Sam (Sales)" } as const;

test("a new quote: the agent fills the intake and sends it for sign-off; the offer waits for the owner", async () => {
  const flow = await quotes.start(engine, exampleRequest, sam);
  const pkg = await engine.claim({ harness: "test" });
  assert.ok(pkg);
  const stepId = `${flow.id}-intake`;
  assert.equal(pkg.run.about, `step:${stepId}`);

  const call = (tool: string, input: unknown, key: string) => engine.callTool(pkg.run.id, tool, { input, idempotencyKey: key });
  assert.equal((await call("set_field", { stepId, field: "company", value: "Nordlys Design", source: "email, subject" }, "a")).status, "executed");
  // A step goes to sign-off only when every field has an answer, even "the request does not say".
  const early = await call("submit_step", { stepId, summary: "Done." }, "early");
  assert.equal(early.status, "error");
  assert.match(early.text ?? "", /Set every field first: contact, .*Use set_field with value null/);
  for (const field of ["contact", "email", "phone", "deliveryAddress", "neededBy", "items"]) {
    await call("set_field", { stepId, field, value: null, source: "not in the email" }, field);
  }
  assert.equal((await call("submit_step", { stepId, summary: "Filled the company; the rest is missing." }, "b")).status, "executed");
  const intake = () => flows.get(flow.id)!.steps[0]!;
  assert.equal(intake().fields.company?.value, "Nordlys Design");
  assert.deepEqual(quotes.pending(intake(), flows.get(flow.id)!), ["u_sam"]);
  await engine.callTool(pkg.run.id, "finish", { input: { status: "done", summary: "Intake sent for sign-off." }, idempotencyKey: "c" });

  // The next step reaches the agent only once the owner has signed the intake off.
  assert.equal(await engine.claim({ harness: "test" }, AbortSignal.timeout(50)), null);
  await quotes.approve(engine, stepId, sam);
  const next = await engine.claim({ harness: "test" });
  assert.equal(next?.run.about, `step:${flow.id}-offer`);
});
