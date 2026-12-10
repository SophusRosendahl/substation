/**
 * Agent-DX eval: copies the repo to a temp dir per task, runs a coding agent on
 * the task (default `claude -p`, override with AGENT_CMD), then runs the guards
 * and writes a result file for manual scoring.
 *
 *   npm run eval              # all tasks
 *   npm run eval -- 02        # tasks whose file name contains "02"
 *   AGENT_CMD="my-agent --prompt-file" npm run eval   # prompt file path is appended
 */
import { execSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const root = path.resolve(here, "../..");
const filter = process.argv[2] ?? "";
const tasks = readdirSync(path.join(here, "tasks")).filter((f) => f.endsWith(".md") && f.includes(filter));
const resultsDir = path.join(here, "results");
mkdirSync(resultsDir, { recursive: true });

const sh = (cmd: string, cwd: string) => {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, output: `${r.stdout ?? ""}${r.stderr ?? ""}`.slice(-4000) };
};

for (const task of tasks) {
  const work = mkdtempSync(path.join(os.tmpdir(), `agentos-eval-${task.replace(".md", "")}-`));
  cpSync(root, work, { recursive: true, filter: (src) => !/node_modules|\/data(\/|$)|\/dist|\.tsbuildinfo$|\.git(\/|$)|\.env$|evals\/agent-dx\/results/.test(src) });
  const prompt = readFileSync(path.join(here, "tasks", task), "utf8");
  console.log(`\n=== ${task} in ${work}`);
  sh("git init -q && git add -A && git -c user.email=eval@local -c user.name=eval commit -qm base", work);
  const install = sh("npm install --no-audit --no-fund", work);

  const promptFile = path.join(work, ".eval-task.md");
  writeFileSync(promptFile, `${prompt}\n\nRead AGENTS.md first. Run npm run check before you finish.\n`);
  const agentCmd = process.env.AGENT_CMD ? `${process.env.AGENT_CMD} ${promptFile}` : `claude -p "$(cat ${promptFile})" --permission-mode acceptEdits`;
  const started = Date.now();
  const agent = sh(agentCmd, work);

  const result = {
    task,
    work,
    agentCmd,
    seconds: Math.round((Date.now() - started) / 1000),
    install: install.ok,
    agentExit: agent.ok,
    check: sh("npm run check", work).ok,
    test: sh("npm test", work).ok,
    e2e: sh("npm run e2e", work).ok,
    diffStat: (() => {
      try {
        return execSync("git add -A && git diff --cached --stat base 2>/dev/null || git diff --cached --stat HEAD", { cwd: work, encoding: "utf8" });
      } catch {
        return "";
      }
    })(),
    agentOutputTail: agent.output,
    // Manual scoring: tick the task's "Done when" list and record the count here.
    score: null as number | null,
    notes: "",
  };
  const file = path.join(resultsDir, `${new Date().toISOString().slice(0, 19).replace(/:/g, "")}-${task.replace(".md", "")}.json`);
  writeFileSync(file, JSON.stringify(result, null, 2));
  console.log(`check=${result.check} test=${result.test} e2e=${result.e2e} -> ${path.relative(root, file)}`);
}
