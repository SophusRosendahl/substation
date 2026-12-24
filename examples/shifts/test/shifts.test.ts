/**
 * The agent's side of the shifts demo, on a real engine: the three decisions
 * the engine makes about assign_shift (applied, proposed, refused), each by
 * the café's own rules.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createEngine, sqliteStorage } from "@substation-ai/engine";
import * as interactions from "../agent/interactions.js";
import { addMessage, addNote, getSchedule, getShift } from "../server/schedule.js";

const engine = createEngine({ interactions: Object.values(interactions), storage: sqliteStorage(":memory:") });
after(() => engine.close());
const sam = { kind: "human", id: "u_sam", name: "Sam" } as const;

test("the chat: time off, then cover; a shift someone holds waits for the manager; nobody goes over their hours", async () => {
  const message = addMessage("Sam", "Maria is out Thursday, cover her shift");
  await engine.record({ artifact: "schedule:week", change: "messaged", actor: sam, ref: message.id });
  const pkg = await engine.claim({ harness: "test" });
  assert.ok(pkg);
  assert.deepEqual(pkg.context.request, { text: "Maria is out Thursday, cover her shift" });
  assert.deepEqual(pkg.tools.map((t) => t.name).filter((n) => !["report_progress", "finish", "request_approval"].includes(n)), ["find_available", "assign_shift", "set_time_off", "reply_in_chat"]);
  let n = 0;
  const call = (tool: string, input: object) => engine.callTool(pkg.run.id, tool, { input, idempotencyKey: `k${++n}` });

  // Maria's shift is hers until she is off that day: before, taking it needs approval; after, it does not.
  assert.equal((await call("assign_shift", { shiftId: "thu_morning_counter", person: "Jonas" })).status, "proposed");
  await call("set_time_off", { person: "Maria", day: "thu" });
  const free = await call("find_available", { shiftId: "thu_morning_counter" });
  assert.deepEqual((free as { output?: { name: string }[] }).output?.map((p) => p.name), ["Jonas", "Aisha"]);
  assert.equal((await call("assign_shift", { shiftId: "thu_morning_counter", person: "Jonas" })).status, "executed");
  assert.equal(getShift("thu_morning_counter").person, "Jonas");

  // Jonas is now at his 32 hours: one more is refused, with the reason.
  const over = await call("assign_shift", { shiftId: "sat_evening_counter", person: "Jonas" });
  assert.equal(over.status, "denied");
  assert.match((over as { reason?: string }).reason ?? "", /Jonas would be at 40 hours, over their 32/);
  // So is a shift for someone without the role.
  assert.equal((await call("assign_shift", { shiftId: "sat_evening_counter", person: "Tom" })).status, "denied");

  // And for someone who already works that day.
  assert.equal((await call("assign_shift", { shiftId: "sat_evening_counter", person: "Aisha" })).status, "denied");
  await call("finish", { outcome: "done", summary: "Covered Thursday." });
});

test("a note on a shift that tags the agent: the swap waits as a proposal, and is applied when the manager accepts", async () => {
  // A note without @agent starts nothing.
  const plain = addNote("tue_evening_counter", "Sam", "Jonas asked about this one");
  await engine.record({ artifact: "schedule:week", change: "noted", actor: sam, ref: plain.id });
  const note = addNote("tue_evening_counter", "Sam", "@agent find someone to swap");
  await engine.record({ artifact: "schedule:week", change: "noted", actor: sam, ref: note.id, meta: { mentionsAgent: true } });
  const pkg = await engine.claim({ harness: "test" });
  assert.ok(pkg);
  assert.deepEqual(pkg.context.request, { text: "@agent find someone to swap", shiftId: "tue_evening_counter" });
  const proposed = await engine.callTool(pkg.run.id, "assign_shift", { input: { shiftId: "tue_evening_counter", person: "Aisha" }, idempotencyKey: "s1" });
  assert.equal(proposed.status, "proposed");
  assert.equal(getShift("tue_evening_counter").person, "Jonas");
  const [proposal] = (await engine.proposals("schedule:week")).filter((p) => p.status === "pending" && (p.input as { person: string }).person === "Aisha");
  await engine.approve(proposal!.id, sam);
  assert.equal(getShift("tue_evening_counter").person, "Aisha");
  assert.equal(getSchedule().people.find((p) => p.name === "Aisha")?.hours, 32);
  // One run per note: the note without @agent started none.
  assert.equal((await engine.runs("schedule:week")).length, 2);
});
