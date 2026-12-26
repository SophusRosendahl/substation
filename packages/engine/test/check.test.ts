/**
 * `substation check` on throwaway apps inside this package (so they resolve
 * @substation-ai/*): one wired correctly, one with an interaction Substation does
 * not run and a tool nothing lists.
 */
import assert from "node:assert/strict";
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
  const report = await checkApp(app(t, station("Object.values(all)")));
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
