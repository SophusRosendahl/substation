/**
 * Agent-DX eval: copies the repo to a temp dir per task, runs a coding agent on
 * the task (default `claude -p`, override with AGENT_CMD), then runs the guards
 * and writes a result file for manual scoring.
 *
 *   npm run eval                     # all tasks
 *   npm run eval -- 02               # tasks whose file name contains "02"
 *   npm run eval -- 02 --no-hint     # without "Read AGENTS.md first": does the agent find it?
 *   AGENT_CMD="my-agent --prompt-file" npm run eval   # prompt file path is appended
 *
 * The agent gets the task text above "## Done when"; the checklist is for the
 * scorer, and evals/ is left out of the agent's copy.
 */
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const root = path.resolve(here, "../..");
const args = process.argv.slice(2);
const hint = !args.includes("--no-hint");
const filter = args.find((a) => !a.startsWith("--")) ?? "";
const tasks = readdirSync(path.join(here, "tasks")).filter((f) => f.endsWith(".md") && f.includes(filter));
const resultsDir = path.join(here, "results");
mkdirSync(resultsDir, { recursive: true });

const AGENT_TIMEOUT_MS = Number(process.env.EVAL_AGENT_TIMEOUT_MS) || 30 * 60_000;
const GUARD_TIMEOUT_MS = 10 * 60_000;
/** What an unattended agent may run besides editing files: the guards and read-only shell commands. */
const ALLOWED_TOOLS = [
  "Bash(npm run check:*)",
  "Bash(npm test:*)",
  "Bash(npm run e2e:*)",
  "Bash(npm run build:*)",
  "Bash(npx tsc:*)",
  "Bash(git status:*)",
  "Bash(git diff:*)",
  "Bash(ls:*)",
  "Bash(grep:*)",
];
/** Path segments never copied: build output, data, secrets, git history and the evals themselves. */
const SKIP = new Set(["node_modules", ".git", "dist", "dist-types", "data", ".env"]);
const copied = (src: string) => {
  const parts = path.relative(root, src).split(path.sep);
  return parts[0] !== "evals" && !parts.some((p) => SKIP.has(p) || p.endsWith(".tsbuildinfo"));
};

/** Runs a shell command in its own process group, so a timeout stops everything it started. */
function sh(cmd: string, cwd: string, timeoutMs = GUARD_TIMEOUT_MS): Promise<{ ok: boolean; output: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, { cwd, shell: true, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let timedOut = false;
    const keep = (chunk: Buffer) => (output = (output + chunk).slice(-4000));
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const kill = (signal: NodeJS.Signals) => {
      try {
        process.kill(-child.pid!, signal);
      } catch {
        // already gone
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill("SIGTERM");
      setTimeout(() => kill("SIGKILL"), 10_000).unref();
    }, timeoutMs);
    const onExit = () => kill("SIGTERM");
    process.once("exit", onExit);
    child.on("close", (code) => {
      clearTimeout(timer);
      process.off("exit", onExit);
      resolve({ ok: code === 0 && !timedOut, output: timedOut ? `${output}\n[timed out after ${timeoutMs / 1000} s]` : output, timedOut });
    });
  });
}
process.once("SIGINT", () => process.exit(130));

for (const task of tasks) {
  const name = `${task.replace(".md", "")}${hint ? "" : "-nohint"}`;
  const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, "");
  const work = mkdtempSync(path.join(os.tmpdir(), `substation-eval-${name}-`));
  cpSync(root, work, { recursive: true, filter: copied });
  console.log(`\n=== ${name} in ${work}`);
  const install = await sh("npm install --no-audit --no-fund", work);
  // After install, so the diff against `base` shows only the agent's work.
  await sh("git init -q && git add -A && git -c user.email=eval@local -c user.name=eval commit -qm base && git tag base", work);

  // The prompt lives with the results, outside the agent's work dir.
  const taskText = readFileSync(path.join(here, "tasks", task), "utf8").split(/^## Done when/m)[0]!.trim();
  const promptFile = path.join(resultsDir, `${stamp}-${name}.prompt.md`);
  writeFileSync(promptFile, `${taskText}\n\n${hint ? "Read AGENTS.md first. " : ""}Run npm run check before you finish.\n`);
  const agentCmd = process.env.AGENT_CMD
    ? `${process.env.AGENT_CMD} '${promptFile}'`
    : `claude -p "$(cat '${promptFile}')" --permission-mode acceptEdits --allowedTools ${ALLOWED_TOOLS.map((t) => `'${t}'`).join(" ")}`;
  const started = Date.now();
  const agent = await sh(agentCmd, work, AGENT_TIMEOUT_MS);
  const seconds = Math.round((Date.now() - started) / 1000);

  const result = {
    task,
    hint,
    work,
    agentCmd,
    seconds,
    install: install.ok,
    agentExit: agent.ok,
    agentTimedOut: agent.timedOut,
    check: (await sh("npm run check", work)).ok,
    test: (await sh("npm test", work)).ok,
    e2e: (await sh("npm run e2e", work)).ok,
    diffStat: (await sh("git add -A && git diff --cached --stat base", work)).output,
    agentOutputTail: agent.output,
    // Manual scoring: tick the task's "Done when" list and record the count here.
    score: null as number | null,
    notes: "",
  };
  const file = path.join(resultsDir, `${stamp}-${name}.json`);
  writeFileSync(file, JSON.stringify(result, null, 2));
  console.log(`check=${result.check} test=${result.test} e2e=${result.e2e} -> ${path.relative(root, file)}`);
}
