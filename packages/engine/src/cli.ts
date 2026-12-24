/**
 * The `substation` command.
 *
 *   substation check            the app in this folder
 *   substation check apps/*     several apps
 *   substation guide            how to build an app on Substation, for a coding agent (AGENTS.md in this package)
 *
 * Prints JSON on stdout and a one-line summary on stderr; exits 1 on errors.
 * Uses a throwaway data folder, so it never touches an app's data.
 */
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkApp } from "./check.js";

const [command, ...args] = process.argv.slice(2);
if (command === "guide") {
  // How to build an app on Substation, for a coding agent: the file this package ships.
  process.stdout.write(readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8"));
  process.exit(0);
}
if (command !== "check") {
  console.error(`Unknown command${command ? ` "${command}"` : ""}. Use: substation check [app folder ...], or substation guide.`);
  process.exit(2);
}

const data = (process.env.SUBSTATION_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "substation-check-")));
const dirs = (args.length ? args : ["."]).filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory());
const apps = [];
for (const dir of dirs) apps.push(await checkApp(dir));
rmSync(data, { recursive: true, force: true });

const all = apps.flatMap((a) => a.issues.map((i) => ({ ...i, app: a.app })));
const errors = all.filter((i) => i.severity === "error").length;
console.log(JSON.stringify({ ok: errors === 0, apps }, null, 2));
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const details = all.map((i) => `${i.severity} ${i.code} (${i.app}): ${i.message}`).join(" ");
console.error(`check: ${errors ? "failed" : "ok"}, ${count(errors, "error")}, ${count(all.length - errors, "warning")}${details ? `. ${details}` : ""}`);
process.exit(errors ? 1 : 0);
