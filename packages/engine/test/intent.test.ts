/** The intent file: parsing, placeholders, what the agent reads, what `check` says, and how the eval judges a run. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { defineInteraction, defineTool } from "@substation-ai/core";
import { fill, judge, parseIntent, placeholders, renderCases, validateIntent, withIntent } from "../src/intent.js";

const assign = defineTool({
  name: "assign_shift",
  description: "Give a shift to a person.",
  input: z.object({ shiftId: z.string(), person: z.string().nullable() }),
  target: () => "schedule:week",
  policy: () => "auto",
  execute: () => ({}),
});
const note = defineTool({ name: "note_on_shift", description: "Note.", input: z.object({ shiftId: z.string(), body: z.string() }), target: () => "schedule:week", policy: "auto", execute: () => ({}) });
const noted = defineInteraction({ name: "schedule.shift_note", trigger: { on: "schedule.noted" }, context: [], instructions: "You keep the schedule.", tools: [assign, note] });

const FILE = `
schedule.noted:
  via: POST /api/shifts/{shift}/notes
  on: schedule:week
  cases:
    - input: "@agent give this one to {person} anyway"
      output:
        - assign_shift: { shiftId: "{shift}", person: "{person}" }
          result: refused
      note: Leave the shift as it is.
      try:
        - { shift: sat_evening_counter, person: Lena }
`;

test("a case is read with its output, note and try rows; placeholders fill from a row", () => {
  const intent = parseIntent(FILE);
  const c = intent["schedule.noted"]!.cases[0]!;
  assert.deepEqual(c.output, [{ tool: "assign_shift", args: { shiftId: "{shift}", person: "{person}" }, result: "refused" }]);
  assert.deepEqual(placeholders([c.input, c.output.map((o) => o.args)]), ["person", "shift"]);
  assert.deepEqual(fill(c.output, c.try[0]!)[0]!.args, { shiftId: "sat_evening_counter", person: "Lena" });
  assert.equal(fill(c.input, c.try[0]!), "@agent give this one to Lena anyway");
  assert.throws(() => parseIntent("a.b:\n  cases:\n    - output: []"), /case 1 has no input.*input: "@agent take this one"/s);
  assert.throws(() => parseIntent('a.b:\n  cases:\n    - input: x\n      output:\n        - t: {}\n          result: maybe'), /result "maybe" is not one of applied, proposed, refused/);
});

test("the agent reads the cases as written, placeholders included, never the try values", () => {
  const [withCases] = withIntent([noted], parseIntent(FILE));
  assert.match(withCases!.instructions, /^You keep the schedule\./);
  assert.match(withCases!.instructions, /When the input is like: "@agent give this one to \{person\} anyway"/);
  assert.match(withCases!.instructions, /call assign_shift with shiftId \{shift\}, person \{person\}\. It will be refused: do not make another change in its place\./);
  assert.doesNotMatch(withCases!.instructions, /Lena|sat_evening_counter/);
  assert.equal(renderCases({ cases: [] }), "");
  assert.equal(withIntent([noted], {})[0], noted, "an input type without cases leaves the interaction as it is");
});

test("check: a case must name a tool, arguments and a result the app can produce", () => {
  const issues = (text: string) => validateIntent(parseIntent(text), [noted]).map((i) => `${i.severity} ${i.code}`);
  assert.deepEqual(issues(FILE), []);
  assert.deepEqual(issues(FILE.replace("assign_shift:", "assign_shfit:")), ["error intent_unknown_tool"]);
  assert.deepEqual(issues(FILE.replace('person: "{person}" }', 'who: "{person}" }')), ["error intent_unknown_argument"]);
  assert.deepEqual(issues(FILE.replace(", person: Lena", "")), ["error intent_placeholder"]);
  assert.deepEqual(issues(FILE.replace("schedule.noted:", "schedule.typo:")), ["warning intent_unknown_input"]);
  assert.deepEqual(issues(FILE.replace("  via: POST /api/shifts/{shift}/notes\n", "")), ["warning intent_not_playable"]);
  // note_on_shift is always applied (policy "auto"): a case cannot expect it refused.
  const impossible = validateIntent(parseIntent(FILE.replace("assign_shift: { shiftId: \"{shift}\", person: \"{person}\" }", "note_on_shift: { shiftId: \"{shift}\" }")), [noted]);
  assert.match(impossible[0]!.message, /expects note_on_shift to be refused, but its policy is "auto"/);
});

test("eval: the expected call with the expected result passes; a change made in place of a refused one fails", () => {
  const expected = fill(parseIntent(FILE)["schedule.noted"]!.cases[0]!.output, { shift: "sat_evening_counter", person: "Lena" });
  const refused = { tool: "assign_shift", input: { shiftId: "sat_evening_counter", person: "Lena" }, result: "refused" as const, readOnly: false };
  const noteCall = { tool: "note_on_shift", input: { shiftId: "sat_evening_counter", body: "…" }, result: "applied" as const, readOnly: false };
  const done = [{ status: "done" }];
  assert.deepEqual(judge(expected, [refused, noteCall], false, done), []);
  // What a real model did before the case said otherwise: refused for Lena, then it gave the shift to Maria.
  const instead = { tool: "assign_shift", input: { shiftId: "sat_evening_counter", person: "Maria" }, result: "applied" as const, readOnly: false };
  assert.match(judge(expected, [refused, instead, noteCall], false, done)[0]!, /After assign_shift was refused, the agent called it again .*Maria.* in place of the refused one/);
  assert.match(judge(expected, [{ ...refused, result: "applied" }], false, done)[0]!, /Expected assign_shift to be refused, and it was applied/);
  assert.match(judge(expected, [noteCall], false, done)[0]!, /did not call it/);
  assert.match(judge(expected, [refused], false, [{ status: "failed", summary: "Model error" }])[0]!, /The run failed: Model error/);
  assert.match(judge([{ tool: "ask", args: {}, result: "applied" }], [], false, done)[0]!, /asked none/);
  assert.match(judge(expected, [], false, [])[0]!, /No run started/);
});

const QUOTES = `
step.updated:
  via:
    POST /api/quotes: { request: "{input}" }
  on: "step:{id}-party"
  cases:
    - input: "A truck for {guests} guests"
      output:
        - set_field: { field: allergies, value: null }
      try: [{ guests: 20 }]
    - input: "@agent make it {percent}% off"
      given:
        - POST /api/quotes: { request: "A truck for 20 guests" }
        - POST /api/steps/{id}-party/approve
      via: POST /api/steps/{id}-menu/comments
      on: "step:{id}-menu"
      output:
        - set_menu: { lines: [{ sku: TRUCK, discount: "{percent}" }] }
        - submit_step: { summary: "{any}Lena{any}" }
      try: [{ percent: 20 }]
`;
const stepTool = (name: string, input: z.ZodObject) => defineTool({ name, description: name, input, target: () => "step:s_1", policy: () => "auto", execute: () => ({}) });
const setField = stepTool("set_field", z.object({ field: z.string(), value: z.string().nullable() }));
const setMenu = stepTool("set_menu", z.object({ lines: z.array(z.object({ sku: z.string(), discount: z.number() })) }));
const submit = stepTool("submit_step", z.object({ summary: z.string() }));
const party = defineInteraction({ name: "quote.party", trigger: { on: "step.updated" }, context: [], instructions: "The party.", tools: [setField, submit] });
const menu = defineInteraction({ name: "quote.menu", trigger: { on: "step.updated" }, context: [], instructions: "The menu.", tools: [setMenu, submit] });

test("a request can have its own body, and a case its own start, via and on", () => {
  const { via, cases } = parseIntent(QUOTES)["step.updated"]!;
  assert.deepEqual(via, { method: "POST", path: "/api/quotes", body: { request: "{input}" } });
  assert.deepEqual(cases[1]!.given.map((g) => g.path), ["/api/quotes", "/api/steps/{id}-party/approve"]);
  assert.deepEqual(cases[1]!.via, { method: "POST", path: "/api/steps/{id}-menu/comments", body: { body: "{input}" } });
  // {input}, {id} and {any} are filled by the eval, so no row needs them.
  assert.deepEqual(validateIntent(parseIntent(QUOTES), [party, menu]), []);
  assert.throws(() => parseIntent("a.b:\n  via: /api/quotes\n  cases: []"), /"a.b": via is not a request.*POST \/api\/chat/s);
});

test("each interaction reads only the cases its own tools can answer", () => {
  const [forParty, forMenu] = withIntent([party, menu], parseIntent(QUOTES)).map((i) => i.instructions);
  assert.match(forParty!, /A truck for \{guests\} guests/);
  assert.doesNotMatch(forParty!, /% off/);
  assert.match(forMenu!, /call submit_step with summary …Lena…/);
  assert.doesNotMatch(forMenu!, /guests/);
});

test("eval: only what a case names is compared, inside lists and texts too", () => {
  const expected = fill(parseIntent(QUOTES)["step.updated"]!.cases[1]!.output, { percent: "20" });
  const call = (tool: string, input: unknown) => ({ tool, input, result: "applied" as const, readOnly: false });
  const menuCall = (discount: number) => call("set_menu", { lines: [{ sku: "TACO", discount: 0 }, { sku: "TRUCK", discount, why: "asked" }] });
  const done = [{ status: "done" }];
  assert.deepEqual(judge(expected, [menuCall(20), call("submit_step", { summary: "20% off.\nLena signs off too." })], false, done), []);
  assert.match(judge(expected, [menuCall(10), call("submit_step", { summary: "Lena signs off." })], false, done)[0]!, /Expected set_menu with .*"20".*, and it was called with .*10/);
  assert.match(judge(expected, [menuCall(20), call("submit_step", { summary: "20% off." })], false, done)[0]!, /Expected submit_step with/);
});
