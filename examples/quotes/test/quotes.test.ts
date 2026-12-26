/**
 * Crumb & Co.'s agent side on a real engine: a new quote hands its first step
 * (the party) to the agent, the next step waits until the owner has signed,
 * and the engine keeps what guests are allergic to off the menu.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

// The app keeps its data in SQLite files: give the test its own folder, before the app loads.
const data = (process.env.SUBSTATION_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "substation-quotes-")));
const { station } = await import("../agent/station.js");
const { blocked, quotes } = await import("../agent/tools.js");
const { flows } = await import("../server/db.js");
const { exampleRequest } = await import("../server/seed.js");
const engine = station.engine;
after(async () => {
  await station.stop();
  rmSync(data, { recursive: true, force: true });
});

const sam = { kind: "human", id: "u_sam", name: "Sam (Bookings)" } as const;
const FIELDS = ["occasion", "customer", "email", "date", "guests", "place", "food", "allergies"];

test("a new quote: the party needs every field answered and its essentials filled; the menu waits for the owner and keeps allergens off", async () => {
  const flow = await quotes.start(engine, { title: "TACO TRUCK!!!", ...exampleRequest }, sam);
  const pkg = (await engine.claim({ harness: "test" }))!;
  const stepId = `${flow.id}-party`;
  assert.equal(pkg.run.about, `step:${stepId}`);
  let key = 0;
  const call = (run: string, tool: string, input: unknown) => engine.callTool(run, tool, { input, idempotencyKey: `k${++key}` });

  assert.equal((await call(pkg.run.id, "set_field", { stepId, field: "occasion", value: "Mia's 8th birthday", source: "email" })).status, "executed");
  // A step goes to sign-off only when every field has an answer, even "they do not say".
  const early = await call(pkg.run.id, "submit_step", { stepId, summary: "Done." });
  assert.equal(early.status, "error");
  assert.match(early.text ?? "", /Set every field first: customer, .*Use set_field with value null/);
  const values: Record<string, string | null> = { date: "2027-06-12", guests: "25 kids and 10 grown-ups", place: null, allergies: "nuts (Mia's cousin)" };
  for (const field of FIELDS.slice(1)) await call(pkg.run.id, "set_field", { stepId, field, value: values[field] ?? null, source: "test" });
  assert.equal((await call(pkg.run.id, "submit_step", { stepId, summary: "Where is it?" })).status, "executed");
  const party = () => flows.get(flow.id)!.steps[0]!;
  assert.deepEqual(quotes.pending(party(), flows.get(flow.id)!), ["u_sam"]);
  assert.match(blocked(party()) ?? "", /Still missing: the place\./);
  await call(pkg.run.id, "finish", { status: "done", summary: "Party sent for sign-off." });

  // The next step reaches the agent only once the owner has signed the party off.
  assert.equal(await engine.claim({ harness: "test" }, AbortSignal.timeout(50)), null);
  await quotes.approve(engine, stepId, sam);
  const next = (await engine.claim({ harness: "test" }))!;
  const menuStep = `${flow.id}-menu`;
  assert.equal(next.run.about, `step:${menuStep}`);

  const setMenu = (sku: string, discount = 0, qty = 1) => call(next.run.id, "set_menu", { stepId: menuStep, lines: [{ sku, qty, discount }] });
  const peanut = await setMenu("CHURRO-PNUT", 0, 35);
  assert.equal(peanut.status, "denied");
  assert.match(peanut.text ?? "", /peanut caramel contains nuts, and the party has an allergy: nuts \(Mia's cousin\)/);
  assert.match((await setMenu("TRK-TACO", 40)).text ?? "", /Discounts stop at 30%/);
  assert.match((await setMenu("TRK-TACO", 0, 2)).text ?? "", /set its qty to 1/);
  assert.equal((await setMenu("TRK-TACO", 20)).status, "executed");
  const menu = flows.get(flow.id)!.steps[1]!;
  assert.deepEqual(quotes.pending(menu, flows.get(flow.id)!), ["u_sam", "u_lena"]);
});
