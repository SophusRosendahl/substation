/**
 * The `substation` command.
 *
 *   substation check            the app in this folder
 *   substation check apps/*     several apps
 *   substation intent           write or refresh agent/intent.yaml: the input types and their tools, for you to add cases
 *   substation eval [--mock]    play the cases of agent/intent.yaml on the model and report what the agent did
 *   substation guide            how to build an app on Substation, for a coding agent (AGENTS.md in this package)
 *   substation setup            ask who plays the agent (the scripted agent or a real model, with its key) and save it in .env;
 *                               an app's `npm run dev` runs it first, and it asks nothing once that is chosen
 *
 * Prints JSON on stdout and a one-line summary on stderr; exits 1 on errors.
 * Uses a throwaway data folder, so it never touches an app's data.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkApp } from "./check.js";

const [command, ...args] = process.argv.slice(2);
const USAGE = "Use: substation check [app folder ...], substation intent [app folder], substation eval [app folder] [--mock], substation setup [app folder], or substation guide.";
if (command === "help" || [command, ...args].some((a) => a === "--help" || a === "-h")) {
  console.log(USAGE);
  process.exit(0);
}
if (command === "guide") {
  // How to build an app on Substation, for a coding agent: the file this package ships.
  process.stdout.write(readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8"));
  process.exit(0);
}
if (command === "setup") {
  const { setup } = await import("./setup.js");
  try {
    const { summary, failed } = await setup(args[0] ?? ".");
    console.log(`\n  ${summary}\n`);
    if (failed) process.exit(1);
  } catch {
    // Ctrl+C: the app does not start.
    process.exit(130);
  }
  process.exit(0);
}
if (command === "intent") {
  // Loading the app's interactions may open its data: use a throwaway folder.
  const tmp = (process.env.SUBSTATION_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "substation-intent-")));
  const { writeIntent } = await import("./intent-file.js");
  const done = await writeIntent(args[0] ?? ".");
  rmSync(tmp, { recursive: true, force: true });
  console.log(JSON.stringify(done, null, 2));
  console.error(`intent: ${done.created ? "created" : "refreshed"} ${done.file}: ${done.inputs.map((i) => `${i.type} (${i.tools} tools, ${i.cases} cases)`).join(", ") || "no input types: export an interaction first"}`);
  process.exit(0);
}
if (command === "eval") {
  const { runEval } = await import("./eval.js");
  const dir = args.find((a) => !a.startsWith("--")) ?? ".";
  const report = await runEval(dir, { model: args.includes("--mock") ? "mock" : "app", log: (line) => console.error(line) });
  console.log(JSON.stringify(report, null, 2));
  const passed = report.rows.filter((r) => r.passed).length;
  console.error(`eval: ${passed} of ${report.rows.length} passed${report.skipped.length ? `, ${report.skipped.length} skipped (${report.skipped.join("; ")})` : ""}`);
  if (!report.rows.length) console.error("eval: failed, because nothing was played. Add a case that can be: with via and on, and try rows for its {placeholders}.");
  process.exit(report.rows.length && passed === report.rows.length ? 0 : 1);
}
if (command !== "check") {
  console.error(`Unknown command${command ? ` "${command}"` : ""}. ${USAGE}`);
  process.exit(2);
}

const data = (process.env.SUBSTATION_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "substation-check-")));
// A pattern (apps/*) also matches files, which are skipped; a path that does not exist is a mistake.
const missing = args.filter((d) => !existsSync(d));
const dirs = (args.length ? args : ["."]).filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory());
if (missing.length || !dirs.length) {
  console.error(`check: failed. ${missing.length ? `There is no folder ${missing.join(", ")}` : `${args.join(", ")} is not a folder`}. Pass the app's folder: the one that holds agent/.`);
  process.exit(1);
}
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
