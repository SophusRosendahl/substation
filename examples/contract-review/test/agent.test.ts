/** The app's agent wiring through the real engine: registration, and what each action does with good and bad input. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { LogEvent, ToolResult } from "@agentos/core";

const dataDir = mkdtempSync(path.join(os.tmpdir(), "agentos-agent-"));
process.env.AGENTOS_DATA_DIR = dataDir;
const defined = await import("../agent/interactions.js");
const { engine, interactions } = await import("../agent/engine.js");
const { db } = await import("../agent/db.js");
const { user } = await import("../server/api.js");
after(() => {
  engine.close();
  rmSync(dataDir, { recursive: true, force: true });
});

/** A human @agent comment on §7, recorded the way server/api.ts does, then claimed like a harness would. */
async function claimMention(body = "@agent align this with our liability cap in the playbook") {
  const id = `c_${Math.random().toString(36).slice(2, 8)}`;
  db.addComment({ id, threadId: id, docId: "contract", authorId: user.id, body, anchorBlockId: "s7", anchorText: "two (2) times" });
  await engine.record({ artifact: `comment:${id}`, change: "created", actor: user, meta: { mentionsAgent: true, target: "doc:contract", thread: `thread:${id}` } });
  const pkg = await engine.claim({ harness: "test" });
  assert.equal(pkg?.run.about, `comment:${id}`);
  let n = 0;
  const call = (tool: string, input: unknown): Promise<ToolResult> => engine.callTool(pkg!.run.id, tool, { input, idempotencyKey: `${tool}#${++n}` });
  return { threadId: id, pkg: pkg!, call };
}

test("every interaction exported from interactions.ts is registered", () => {
  assert.deepEqual(interactions, Object.values(defined));
  assert.deepEqual(interactions.map((i) => i.name), ["comment.mention", "task.mention"]);
});

test("a run started by a reply sees the text its thread is about", async () => {
  const { threadId, call } = await claimMention();
  db.addComment({ id: "c_reply", threadId, docId: "contract", authorId: user.id, body: "@agent also make it mutual" });
  await engine.record({ artifact: "comment:c_reply", change: "created", actor: user, meta: { mentionsAgent: true, target: "doc:contract", thread: `thread:${threadId}` } });
  // A thread runs one at a time: the reply waits for the first run.
  assert.equal(await engine.claim({ harness: "test" }), null);
  await call("finish", { outcome: "done", summary: "ok" });
  const pkg = await engine.claim({ harness: "test" });
  assert.deepEqual(pkg?.context.thread, {
    threadId,
    request: "@agent also make it mutual",
    anchor: { blockId: "s7", text: "two (2) times" },
    history: [
      { author: user.id, body: "@agent align this with our liability cap in the playbook" },
      { author: user.id, body: "@agent also make it mutual" },
    ],
  });
});

test("read_document is a read: recorded in the run's detail, no event in the log", async () => {
  const { pkg, call } = await claimMention();
  const logged: LogEvent[] = [];
  const unsubscribe = engine.subscribe(["doc:playbook"], (e) => logged.push(e));
  const result = await call("read_document", { docId: "playbook" });
  unsubscribe();
  assert.equal(result.status, "executed");
  assert.deepEqual(logged, []);
  const { detail } = await engine.run(pkg.run.id);
  assert.ok(detail.some((d) => d.kind === "tool_call" && d.tool === "read_document" && d.result.status === "executed" && d.readOnly === true));
  assert.equal(pkg.tools.find((t) => t.name === "read_document")?.policy, "auto");
});

test("mentions in one thread that arrive before the agent starts are one run that handles both", async () => {
  const id = "c_burst";
  db.addComment({ id, threadId: id, docId: "contract", authorId: user.id, body: "@agent align this with our liability cap in the playbook", anchorBlockId: "s7", anchorText: "two (2) times" });
  db.addComment({ id: "c_burst2", threadId: id, docId: "contract", authorId: user.id, body: "@agent and keep it mutual" });
  for (const c of [id, "c_burst2"]) {
    await engine.record({ artifact: `comment:${c}`, change: "created", actor: user, meta: { mentionsAgent: true, target: "doc:contract", thread: `thread:${id}` } });
  }
  const pkg = (await engine.claim({ harness: "test" }))!;
  assert.deepEqual(pkg.inputs.map((e) => e.artifact), ["comment:c_burst", "comment:c_burst2"]);
  assert.equal((pkg.context.thread as { request: string }).request, "@agent align this with our liability cap in the playbook\n\n@agent and keep it mutual");
  assert.match(pkg.prompt.user, /2 events, oldest first/);
  await engine.callTool(pkg.run.id, "finish", { input: { outcome: "done", summary: "ok" }, idempotencyKey: "f" });
});

test("read_document with a wrong id is a tool error that lists the valid ids", async () => {
  const { call } = await claimMention();
  assert.deepEqual(await call("read_document", { docId: "playbok" }), { status: "error", message: 'No document "playbok". Valid ids: contract, playbook.', text: 'No document "playbok". Valid ids: contract, playbook.' });
  const byTitle = await call("read_document", { docId: "Contracting Playbook" });
  assert.equal(byTitle.status, "error");
  assert.match((byTitle as { message: string }).message, /docId: use the id exactly as the context gives it, e\.g\. "playbook": not a title/);
});

test("reply_to_thread only posts in the run's own thread", async () => {
  const other = await claimMention();
  const { threadId, call } = await claimMention();
  const elsewhere = await call("reply_to_thread", { threadId: other.threadId, body: "hello" });
  const message = `You can only reply in this run's own thread. Call it again with threadId "${threadId}" (thread.threadId from the context).`;
  assert.deepEqual(elsewhere, { status: "error", message, text: message });
  const prefixed = await call("reply_to_thread", { threadId: `thread:${threadId}`, body: "hello" });
  assert.match((prefixed as { message: string }).message, /threadId: use the id exactly as the context gives it, e\.g\. "c_x1y2": not a title, no "type:" prefix/);
  assert.equal((await call("reply_to_thread", { threadId, body: "Done." })).status, "executed");
  assert.deepEqual(db.thread(threadId).map((c) => [c.authorId, c.body]), [[user.id, "@agent align this with our liability cap in the playbook"], ["agent", "Done."]]);
  assert.deepEqual(db.thread(other.threadId).length, 1, "nothing was posted in the other thread");
});

test("propose_edit: a refused section refuses the call and says what may be sent again", async () => {
  const { rule } = db.setRule({ docId: "contract", blockId: "s12", decision: "deny", note: "Indemnities are locked" });
  const { call } = await claimMention();
  const edits = [
    { find: "two (2) times the fees paid by Customer", replace: "the fees paid by Customer", rationale: "playbook" },
    { find: "three (3) times the fees paid", replace: "the fees paid", rationale: "playbook" },
  ];
  const denied = await call("propose_edit", { docId: "contract", edits });
  assert.equal(denied.status, "denied");
  assert.match((denied as { reason: string }).reason, /Nothing from this call was applied\. You may send the other edits again in a new propose_edit call, without the edits to §12 Indemnification\./);
  assert.deepEqual(await engine.proposals("doc:contract"), []);
  const proposed = await call("propose_edit", { docId: "contract", edits: [edits[0]] });
  assert.equal(proposed.status, "proposed");
  db.deleteRule(rule.id);
});

test("propose_edit: problems with the quotes come back together, before any proposal exists", async () => {
  const { call } = await claimMention();
  const result = await call("propose_edit", {
    docId: "contract",
    edits: [
      { find: "Governing Law", replace: "Applicable Law", rationale: "" },
      { find: "Governing Law", replace: "Governing Law and Jurisdiction", rationale: "" },
      { find: "material breach", replace: "material breach", rationale: "" },
    ],
  });
  assert.equal(result.status, "error");
  const message = (result as { message: string }).message;
  assert.match(message, /Edit 3 of 3: replace is the same as find/);
  assert.match(message, /Edits 1 and 2 quote the same text in §13 Governing Law \(s13\)/);
});
