/** Tasks: the API, and the agent working a ticket through the real engine (update it, comment, assign follow-ups). */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { LogEvent, ToolResult } from "@agentos/core";

const dataDir = mkdtempSync(path.join(os.tmpdir(), "agentos-tasks-"));
process.env.AGENTOS_DATA_DIR = dataDir;
const { api } = await import("../server/api.js");
const { engine } = await import("../agent/engine.js");
const { db } = await import("../agent/db.js");

const server = createServer((req, res) => api(req, res)).listen(0);
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://localhost:${(server.address() as AddressInfo).port}`;
after(() => {
  server.close();
  engine.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function send(method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json()) as any };
}

/** The run the last tagAgent claimed: a ticket runs one at a time, so it is finished before the next tag. */
let lastRun: string | undefined;

/** Comments on a task over the API, then claims the run it started, as a harness would. */
async function tagAgent(taskId: string, body: string) {
  if (lastRun) await engine.callTool(lastRun, "finish", { input: { outcome: "done", summary: "test" }, idempotencyKey: "test-finish" });
  const comment = (await send("POST", `/api/tasks/${taskId}/comments`, { body })).body;
  const pkg = await engine.claim({ harness: "test" });
  assert.equal(pkg?.run.about, `task_comment:${comment.id}`);
  lastRun = pkg!.run.id;
  let n = 0;
  const call = (tool: string, input: unknown): Promise<ToolResult> => engine.callTool(pkg!.run.id, tool, { input, idempotencyKey: `${tool}#${++n}` });
  return { pkg: pkg!, call };
}

test("tasks are seeded, and a person's changes are logged on the board with the activity", async () => {
  const tasks = (await send("GET", "/api/tasks")).body;
  assert.ok(tasks.some((t: any) => t.id === "t_check" && t.status === "todo" && t.assignee === "u_demo"));
  const seen: LogEvent[] = [];
  const unsubscribe = engine.subscribe(["board:tasks"], (e) => seen.push(e));
  const moved = await send("PATCH", "/api/tasks/t_signer", { status: "in_review" });
  unsubscribe();
  assert.equal(moved.body.status, "in_review");
  assert.deepEqual(seen.map((e) => `${e.artifact} ${e.change}`), ["task:t_signer updated"]);
  assert.equal((await send("GET", "/api/tasks/t_signer/activity")).body.at(-1).body, "moved this to Ready for review");
  const bad = await send("PATCH", "/api/tasks/t_signer", { assignee: "agent" });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /Hand a task to the agent with an @agent comment instead\./);
});

test("only an @agent comment on a task starts a run", async () => {
  const plain = (await send("POST", "/api/tasks/t_signer/comments", { body: "Chased them again." })).body;
  assert.deepEqual(await engine.runs(`task_comment:${plain.id}`), []);
});

test("the agent works a ticket: in progress, then in review back to the requester, with a comment", async () => {
  const { pkg, call } = await tagAgent("t_check", "@agent take this one");
  const context = pkg.context.task as any;
  assert.equal(context.taskId, "t_check");
  assert.equal(context.request, "@agent take this one");
  assert.deepEqual(pkg.context.people, db.people());

  assert.equal((await call("update_task", { taskId: "t_check", status: "in_progress", assignee: "agent" })).status, "executed");
  assert.equal(db.task("t_check")?.assignee, "agent");
  assert.equal((await call("update_task", { taskId: "t_check", status: "in_review", assignee: "u_demo" })).status, "executed");
  assert.equal((await call("comment_on_task", { taskId: "t_check", body: "§7 and §12 need Legal." })).status, "executed");
  assert.deepEqual(
    db.activity("t_check").filter((a) => a.authorId === "agent").map((a) => a.body),
    ["moved this to In progress and assigned it to Agent", "moved this to Ready for review and assigned it to Sam (Legal)", "§7 and §12 need Legal."],
  );

  // Only a person closes a ticket.
  const close = await call("update_task", { taskId: "t_check", status: "done" });
  assert.equal(close.status, "denied");
  assert.match(JSON.stringify(close), /Only a person closes a task/);

  // The agent stays on its own ticket, and assigns only real people.
  const other = await call("update_task", { taskId: "t_signer", status: "in_progress" });
  assert.equal(other.status, "error");
  assert.match(JSON.stringify(other), /Call it again with taskId \\"t_check\\"/);
  const nobody = await call("update_task", { taskId: "t_check", assignee: "u_nobody" });
  assert.match(JSON.stringify(nobody), /No person \\"u_nobody\\"\. Use an id from people/);
});

test("a task a person closed while the agent worked keeps its status", async () => {
  const { call } = await tagAgent("t_check", "@agent take this one");
  const before = db.task("t_check")!.status;
  await send("PATCH", "/api/tasks/t_check", { status: "done" });
  const late = await call("update_task", { taskId: "t_check", status: "in_review", assignee: "u_demo" });
  assert.equal(late.status, "error");
  assert.match(JSON.stringify(late), /A person closed this task while you worked/);
  assert.equal(db.task("t_check")?.status, "done");
  // The UI and the agent share one schema: a bad status is refused at both doors.
  assert.equal((await send("PATCH", "/api/tasks/t_check", { status: "closed" })).status, 400);
  assert.equal((await call("update_task", { taskId: "t_check", status: "closed" })).status, "error");
  await send("PATCH", "/api/tasks/t_check", { status: before });
});

test("the agent assigns follow-ups to people; they show on the board", async () => {
  const { call } = await tagAgent("t_check", "@agent create the follow-ups and assign them");
  const seen: LogEvent[] = [];
  const unsubscribe = engine.subscribe(["board:tasks"], (e) => seen.push(e));
  const made = await call("create_task", { parentId: "t_check", title: "Approve the §7 change", body: "Decide.", assignee: "u_demo" });
  unsubscribe();
  assert.equal(made.status, "executed");
  const task = db.tasks().find((t) => t.title === "Approve the §7 change")!;
  assert.deepEqual({ parentId: task.parentId, assignee: task.assignee, createdBy: task.createdBy, status: task.status, docId: task.docId }, {
    parentId: "t_check", assignee: "u_demo", createdBy: "agent", status: "todo", docId: "contract",
  });
  assert.deepEqual(seen.map((e) => `${e.artifact} ${e.change}`), ["board:tasks updated"]);
});
