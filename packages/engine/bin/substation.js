#!/usr/bin/env node
// The `substation` command: a committed file, so npm links it before the build creates dist/.
// An app's agent files are TypeScript, so the command runs under tsx, found from here: package managers may not link it into the app.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const run = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), "--no-warnings", cli, ...process.argv.slice(2)], { stdio: "inherit" });
if (run.error) console.error(`substation could not start: ${run.error.message}.`);
process.exit(run.status ?? 1);
