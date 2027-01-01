/**
 * `substation check` on throwaway apps inside this package (so they resolve
 * @substation-ai/*): one wired correctly, one with an interaction Substation does
 * not run and a tool nothing lists.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { checkApp } from "../src/index.js";

const TOOLS = `
import { defineTool } from "@substation-ai/core";
import { z } from "zod";
const tool = (name: string) => defineTool({ name, description: name, input: z.object({ id: z.string() }), target: ({ id }) => \`note:\${id}\`, policy: "auto", execute: () => null });
export const rename = tool("rename_note");
export const archive = tool("archive_note");
`;
const INTERACTIONS = `
import { defineInteraction } from "@substation-ai/core";
import { rename } from "./tools.js";
const on = (name: string, change: string) => defineInteraction({ name, trigger: { on: \`note.\${change}\` }, context: [], instructions: "Do it.", tools: [rename] });
export const commented = on("note.mention", "commented");
export const created = on("note.new", "created");
`;
const station = (interactions: string) => `
import { Substation } from "../../../src/index.js";
import * as all from "./interactions.js";
export const station = new Substation({ interactions: ${interactions}, data: import.meta.dirname + "/../data" });
`;

function app(t: TestContext, osFile: string) {
  const dir = mkdtempSync(path.join(import.meta.dirname, ".app-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, "agent"));
  writeFileSync(path.join(dir, "agent", "tools.ts"), TOOLS);
  writeFileSync(path.join(dir, "agent", "interactions.ts"), INTERACTIONS);
  writeFileSync(path.join(dir, "agent", "station.ts"), osFile);
  return dir;
}

test("substation check: lists each interaction with its tools, and warns about a tool in agent/tools.ts nothing lists", async (t) => {
  const dir = app(t, station("Object.values(all)"));
  writeFileSync(path.join(dir, "server.ts"), 'export const changes = ["commented", "created"];');
  const report = await checkApp(dir);
  assert.deepEqual(report.interactions.map((i) => [i.name, i.trigger, i.tools?.find((x) => x.name === "rename_note")?.policy]), [
    ["note.mention", "note.commented", "auto"],
    ["note.new", "note.created", "auto"],
  ]);
  assert.deepEqual(report.issues.map((i) => [i.severity, i.code]), [["warning", "unused_tool"]]);
  assert.match(report.issues[0]!.message, /Tool "archive_note" \(archive in agent\/tools\.ts\) is not listed by any interaction\. Add archive to an interaction's tools, or delete it\./);
});

test("substation check: an exported interaction the Substation does not run is an error that says how to fix it", async (t) => {
  const report = await checkApp(app(t, station("[all.commented]")));
  const error = report.issues.find((i) => i.severity === "error");
  assert.equal(error?.code, "not_registered");
  assert.match(error?.message ?? "", /Interaction "note\.new" is exported from agent\/interactions\.ts but agent\/station\.ts does not pass it to new Substation.*Add it to the Substation's interactions\./);
});

test("substation check: a wrong path to intent.yaml, and one the Substation is not given, are errors", async (t) => {
  const withIntent = (extra: string) => station("Object.values(all)").replace("data:", `${extra} data:`);
  const wrong = await checkApp(app(t, withIntent('intent: new URL("./intnt.yaml", import.meta.url),')));
  assert.match(wrong.issues.find((i) => i.code === "intent_missing")?.message ?? "", /intnt\.yaml as intent, but there is no such file\. Run `substation intent`/);
  const dir = app(t, station("Object.values(all)"));
  writeFileSync(path.join(dir, "agent", "intent.yaml"), "note.commented:\n  cases: []\n");
  assert.match((await checkApp(dir)).issues.find((i) => i.code === "intent_unused")?.message ?? "", /does not pass it.*Add intent: new URL/);
});

test("the substation command: check on a folder that is not there, and an eval that plays nothing, exit 1 and say why", (t) => {
  const cli = path.resolve(import.meta.dirname, "../src/cli.ts");
  const run = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", "--no-warnings", cli, ...args], { encoding: "utf8" });
  const missing = run("check", "no-such-folder");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /There is no folder no-such-folder\. Pass the app's folder/);
  const dir = app(t, station("Object.values(all)"));
  writeFileSync(path.join(dir, "agent", "intent.yaml"), 'note.commented:\n  cases:\n    - input: "@agent rename this"\n      output:\n        - rename_note: {}\n');
  const empty = run("eval", dir, "--mock");
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /0 of 0 passed, 1 skipped.*\neval: failed, because nothing was played/);
});

test("substation check: a change renamed in a component is an error that names the evals it breaks; a removed one is a warning", async (t) => {
  const check = async (page: string, server = "") => {
    const dir = app(t, station("Object.values(all)").replace("data:", 'intent: new URL("./intent.yaml", import.meta.url), data:'));
    writeFileSync(path.join(dir, "agent", "intent.yaml"), 'note.commented:\n  via: POST /api/notes/n_1\n  on: "note:n_1"\n  cases:\n    - input: "@agent rename this"\n      output:\n        - rename_note: {}\n');
    mkdirSync(path.join(dir, "src"));
    writeFileSync(path.join(dir, "src", "Note.tsx"), page);
    writeFileSync(path.join(dir, "server.ts"), `export const made = { change: "created" };${server}`);
    return (await checkApp(dir)).issues.filter((i) => i.code.startsWith("change_"));
  };
  const hook = (changes: string, ref = "`note:${id}`") => `// useAgentic("note:x", { old: save })\nconst agent = useAgentic(${ref}, ${changes}, { onChange: () => refetch({ a: 1 }) });`;

  assert.deepEqual(await check(hook("{ commented: (body: string) => api.comment(id, body) }")), []);
  const [renamed] = await check(hook("{ replied: (body: string) => api.comment(id, body) }"));
  assert.equal(renamed?.severity, "error");
  assert.match(renamed?.message ?? "", /^src\/Note\.tsx records "note\.replied", but "note\.mention" waits for "note\.commented", which nothing in the app records: the agent does not wake\. One case in agent\/intent\.yaml no longer fits the app: "@agent rename this"\. Use one name/);
  // The ref in a variable, and a save in short form.
  assert.equal((await check(`const ref = \`note:\${id}\` as const;\n${hook("{ replied, async moved(to: string) {} }", "ref")}`))[0]?.code, "change_renamed");
  const [removed] = await check("export const Note = () => null;");
  assert.equal(removed?.severity, "warning");
  assert.match(removed?.message ?? "", /Nothing in the app records "note\.commented".*"@agent rename this"/);

  // What the source does not say is never reported: recorded on the server, or names built elsewhere.
  assert.deepEqual(await check(hook("{ replied: save }"), ' record({ change: "commented" });'), []);
  assert.deepEqual(await check(hook("saves")), []);
  assert.deepEqual(await check(hook("{ ...saves, replied: save }")), []);
});
