/** The mocked model plays the cases of an app it has no scenario for. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { scriptedStep, type ToolOutcome } from "../src/worker/script.js";

const prompt = (note: string, extra = "") => `## Instructions
Help with the order.

## What the right response looks like
Cases the people who run this app wrote.
- When the input is like: "@agent change the quantity to {quantity}"
  Right: call suggest_change with orderId {order}, quantity {quantity}. It will wait for a person's approval: say that it is waiting, and for whom.
  Right: call add_note with orderId {order}.
  Say what you suggested.
- When the input is like: "@agent cancel this"
  Right: ask the person before you act.
  Right: call add_note with orderId {order}, body …cancelled….

## Context
### order
${JSON.stringify({ customer: "Freja", notes: [{ body: "@agent cancel this" }, { body: note }] }, null, 2)}${extra}`;
const user = "## Input\n- 2026-01-01 · Sam (human) · order.note_added · order:o_1 · mentionsAgent=true";
const tools = ["suggest_change", "add_note", "report_progress", "finish"];
const schemas = {
  suggest_change: { type: "object", required: ["orderId", "status", "rationale"], properties: { orderId: { type: "string" }, quantity: { type: "integer" }, status: { type: "string", enum: ["open", "shipped"] }, rationale: { type: "string" } } },
  add_note: { type: "object", required: ["orderId", "body"], properties: { orderId: { type: "string" }, body: { type: "string" } } },
};
const play = (note: string, results: ToolOutcome[] = [], turn = results.length, extra = "") => scriptedStep({ systemPrompt: prompt(note, extra), user, tools, schemas, turn, results })[0]!;

test("mock: plays the case the newest @agent text fits, with the item's id, typed values and what the schema requires", () => {
  const first = play("@agent Change the quantity to 50.");
  assert.equal(first.name, "suggest_change");
  const { rationale, ...args } = first.args;
  assert.deepEqual(args, { orderId: "o_1", quantity: 50, status: "open" });
  assert.match(String(rationale), /mocked model/);

  const proposed = { name: "suggest_change", text: "Proposal p_1 waits for approval.", isError: false };
  const second = play("@agent change the quantity to 50", [proposed]);
  assert.equal(second.name, "add_note");
  assert.match(String(second.args.body), /waits for you to accept/);
  assert.equal(play("@agent change the quantity to 50", [proposed, { name: "add_note", text: "{}", isError: false }]).args.outcome, "done");
});

test("mock: a case that asks first ends the run to wait, and carries on after the answer", () => {
  assert.equal(play("@agent cancel this").name, "request_approval");
  assert.equal(play("@agent cancel this", [{ name: "request_approval", text: "Asked. Wait.", isError: false }]).args.outcome, "needs_input");
  const yes = play("@agent cancel this", [], 0, '\n\n## Continuation\nSam answered: "Yes, go ahead".');
  assert.equal(yes.name, "add_note");
  assert.match(String(yes.args.body), /cancelled/);
  assert.match(String(play("@agent cancel this", [], 0, '\n\n## Continuation\nSam answered: "No, leave it".').args.summary), /Left it/);
});

test("mock: a request no case fits is answered with the cases it knows", () => {
  const { name, args } = play("@agent tell me a joke");
  assert.equal(name, "finish");
  assert.match(String(args.summary), /only know the cases in agent\/intent.yaml: "@agent change the quantity to \{quantity\}"/);
});
