/**
 * The tickets walkthrough (examples/tasks/README.md), step by step, on a copy
 * of the app, so the README's steps keep working:
 * 1. the plain app: its API answers and there is no agent/ folder;
 * 2. `git apply` the connect step, start the dev server, record an @agent
 *    comment the way useAgentic does;
 * 3. agentos writes agent/engine.ts, agent/ticket.ts and agent/tools.ts, the
 *    copy typechecks, and the mocked agent answers;
 * 4. `git apply` the tools step: the next @agent comment moves the ticket to
 *    in review, assigned back, with the agent's comment.
 * Runs with the mocked model on any harness (AGENTOS_HARNESS). The copy is
 * examples/.tasks-walkthrough (git-ignored), removed at the end.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = path.join(root, "examples/tasks");
const copy = path.join(root, "examples/.tasks-walkthrough");
const port = await new Promise<number>((resolve) => {
  const s = createServer().listen(0, () => {
    const p = (s.address() as { port: number }).port;
    s.close(() => resolve(p));
  });
});
const base = `http://localhost:${port}`;

rmSync(copy, { recursive: true, force: true });
cpSync(source, copy, { recursive: true, filter: (f) => !/[\\/](node_modules|data|dist-types|agent)$/.test(f) });
const dataDir = mkdtempSync(path.join(os.tmpdir(), "agentos-walkthrough-"));
const apply = (step: string) => execFileSync("git", ["apply", "-p3", `--directory=${path.relative(root, copy)}`, path.join(source, "steps", step)], { cwd: root, stdio: "inherit" });
const typecheck = () => execFileSync(process.execPath, [createRequire(import.meta.url).resolve("typescript/bin/tsc"), "-b", copy], { cwd: root, stdio: "inherit" });

let dev: ReturnType<typeof spawn> | undefined;
const stop = () => {
  try {
    if (dev) process.kill(-dev.pid!, "SIGTERM");
  } catch {
    // already gone
  }
  rmSync(copy, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
};
process.on("exit", stop);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(1));

async function until<T>(what: string, check: () => Promise<T | undefined>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check().catch(() => undefined);
    if (value) return value;
    if (Date.now() > end) throw new Error(`walkthrough: timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
const json = async <T>(url: string, init?: RequestInit) => {
  const res = await fetch(base + url, init);
  if (!res.ok) throw new Error(`${url}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
};
const post = <T>(url: string, body: unknown) => json<T>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
type Ticket = { status: string; assignee: string; comments: { id: string; author: string; body: string }[] };
type Run = { id: string; status: string; summary?: string };

/** A comment saved by the app, then recorded the way useAgentic records it. */
async function comment(body: string) {
  const saved = await post<{ id: string }>("/api/tickets/t_1/comments", { body });
  await post("/agentos/events", { artifact: "ticket:t_1", change: "commented", actor: { kind: "human", id: "u_sam", name: "Sam" }, ref: saved.id, meta: { mentionsAgent: true } });
}
const runs = () => json<Run[]>("/agentos/runs?target=ticket:t_1");

try {
  // Step 2 is applied before the server starts: step 1 alone needs no check beyond the patch applying.
  apply("2-connect.patch");
  const vite = path.join(path.dirname(createRequire(import.meta.url).resolve("vite/package.json")), "bin/vite.js");
  dev = spawn(process.execPath, [vite, "--port", String(port), "--strictPort"], {
    cwd: copy,
    env: { ...process.env, AGENTOS_WORKER: path.join(root, "e2e/worker.ts"), AGENTOS_MODEL: "mock", AGENTOS_MOCK_DELAY_MS: "100", AGENTOS_DATA_DIR: dataDir },
    stdio: ["ignore", "inherit", "inherit"],
    detached: true,
  });
  await until("the dev server", () => json<unknown[]>("/api/tickets"));
  if (existsSync(path.join(copy, "agent"))) throw new Error("walkthrough: agent/ exists before anything connected to the engine.");

  // Step 3: the first @agent writes the starter setup, and the mocked agent answers.
  await comment("@agent what's blocking this?");
  const first = await until("the starter run", async () => (await runs()).find((r) => r.status === "done" || r.status === "failed"));
  if (first.status !== "done" || !first.summary?.includes("I read the ticket")) throw new Error(`walkthrough: step 3 run ended ${first.status}: ${first.summary}`);
  for (const file of ["engine.ts", "interactions.ts", "ticket.ts", "tools.ts"]) {
    if (!existsSync(path.join(copy, "agent", file))) throw new Error(`walkthrough: agentos did not write agent/${file}.`);
  }
  typecheck();
  console.log("WALKTHROUGH: steps 2-3 passed (connected; @agent wrote agent/ticket.ts and agent/tools.ts; the agent answered)");

  // Step 4: the tools. The dev server reloads the engine; the next @agent takes the ticket and hands it back.
  apply("4-tools.patch");
  typecheck();
  // Vite sees agent/tools.ts change and loads a new engine; give it a moment before the next comment.
  await new Promise((r) => setTimeout(r, 3000));
  await comment("@agent take this one");
  const ticket = await until("the ticket in review", async () => {
    const t = await json<Ticket>("/api/tickets/t_1");
    return t.status === "in_review" && t.assignee === "Sam" && t.comments.some((c) => c.author === "Agent") ? t : undefined;
  });
  const last = await until("the step 4 run to end", async () => (await runs()).find((r) => r.id !== first.id && !["queued", "running"].includes(r.status)));
  if (last.status !== "done") throw new Error(`walkthrough: step 4 run ended ${last.status}: ${last.summary}`);
  console.log(`WALKTHROUGH: step 4 passed (the agent moved the ticket to ${ticket.status}, assigned to ${ticket.assignee}, and commented)`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  process.exit();
}
