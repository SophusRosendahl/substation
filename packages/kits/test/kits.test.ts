/** The agent modules through the real engine, on in-memory stores: what each action does with good and bad input. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { defineInteraction, type LogEvent, type Principal, type ToolResult } from "@substation/core";
import { createEngine, sqliteStorage } from "@substation/engine";
import { commentThreads, taskTracker, textDocuments, type Activity, type EditRule, type Task, type TextDoc, type ThreadComment } from "../dist/index.js";

const user: Principal = { kind: "human", id: "u_sam", name: "Sam" };
const docs: TextDoc[] = [
  {
    id: "contract",
    title: "MSA",
    related: ["playbook"],
    blocks: [
      { id: "s7", text: "7. Limitation of Liability. Liability shall not exceed two (2) times the fees paid by Customer. A material breach ends it." },
      { id: "s12", text: "12. Indemnification. Indemnities are subject to a cap of three (3) times the fees paid." },
      { id: "s13", text: "13. Governing Law. Governing Law is England." },
    ],
  },
  { id: "playbook", title: "Playbook", blocks: [{ id: "p1", text: "Liability cap. One times annual fees." }] },
];
const comments: ThreadComment[] = [];
const rules: EditRule[] = [];
const tasks: Task[] = [{ id: "t_check", title: "Check the MSA", body: "", status: "todo", assignee: "u_sam", docId: "contract", createdBy: "u_alex" }];
const activity: Activity[] = [];

const documents = {
  get: (id: string) => docs.find((d) => d.id === id),
  list: () => docs,
  saveBlocks: (id: string, changed: TextDoc["blocks"]) => {
    const doc = docs.find((d) => d.id === id)!;
    doc.blocks = doc.blocks.map((b) => changed.find((c) => c.id === b.id) ?? b);
  },
};
const threads = commentThreads({ get: (id) => comments.find((c) => c.id === id), thread: (t) => comments.filter((c) => c.threadId === t), add: (c) => void comments.push(c) }, { documents });
const text = textDocuments(documents, { docOf: threads.docOf, rules: (docId) => rules.filter((r) => r.docId === docId), fallback: threads.editMode });
const board = taskTracker(
  {
    get: (id) => tasks.find((t) => t.id === id),
    list: () => tasks,
    save: (t) => void tasks.splice(tasks.findIndex((x) => x.id === t.id) >>> 0, 1, t),
    activity: (id) => activity.filter((a) => a.taskId === id),
    activityItem: (id) => activity.find((a) => a.id === id),
    addActivity: (a) => void activity.push(a),
  },
  { people: [{ id: "u_sam", name: "Sam" }, { id: "u_alex", name: "Alex" }] },
);
const engine = createEngine({
  storage: sqliteStorage(":memory:"),
  claimWaitMs: 50,
  interactions: [
    defineInteraction({ name: "comment.mention", trigger: threads.trigger, context: [threads.thread, text.document, text.related], instructions: threads.instructions, actions: [text.readDocument, text.proposeEdit, threads.replyToThread] }),
    defineInteraction({ name: "task.mention", trigger: board.trigger, context: [board.task, board.people], instructions: board.instructions, actions: [board.updateTask, board.commentOnTask, board.createTask] }),
  ],
});
after(() => engine.close());

const HERO = "@agent align this with our liability cap in the playbook";
/** Claims the next run and returns a tool caller for it. */
async function claim() {
  const pkg = (await engine.claim({ harness: "test" }))!;
  assert.ok(pkg, "a run is queued");
  let n = 0;
  const call = (tool: string, input: unknown): Promise<ToolResult> => engine.callTool(pkg.run.id, tool, { input, idempotencyKey: `${tool}#${++n}` });
  return { pkg, call };
}
/** A person's @agent comment on §7, posted through the module's door, then claimed like a harness would. */
async function mention(body = HERO, mode?: "edit") {
  const c = await threads.post(engine, { docId: "contract", body, anchorBlockId: "s7", anchorText: "two (2) times", ...(mode ? { mode } : {}) }, user);
  return { threadId: c.threadId, ...(await claim()) };
}
const message = (r: ToolResult) => (r as { message: string }).message;

test("a run started by a reply sees the text its thread is about; a thread runs one at a time", async () => {
  const { threadId, call } = await mention();
  await threads.post(engine, { docId: "contract", threadId, body: "@agent also make it mutual" }, user);
  assert.equal(await engine.claim({ harness: "test" }), null);
  await call("finish", { outcome: "done", summary: "ok" });
  const { pkg } = await claim();
  assert.deepEqual(pkg.context.thread, {
    threadId,
    request: "@agent also make it mutual",
    anchor: { blockId: "s7", text: "two (2) times" },
    history: [{ author: user.id, body: HERO }, { author: user.id, body: "@agent also make it mutual" }],
  });
  assert.deepEqual(pkg.context.related, [{ id: "playbook", title: "Playbook" }]);
});

test("a comment is checked against the document before it is stored", async () => {
  await assert.rejects(threads.post(engine, { docId: "contract", body: "hi", anchorBlockId: "s7", anchorText: "not there" }, user), /anchorText is not in section s7/);
  await assert.rejects(threads.post(engine, { docId: "nope", body: "hi" }, user), /Valid ids: contract, playbook/);
});

test("read_document is a read: recorded in the run's detail, no event; a wrong id lists the valid ones", async () => {
  const { pkg, call } = await mention();
  const logged: LogEvent[] = [];
  const unsubscribe = engine.subscribe(["doc:playbook"], (e) => logged.push(e));
  assert.equal((await call("read_document", { docId: "playbook" })).status, "executed");
  unsubscribe();
  assert.deepEqual(logged, []);
  const { detail } = await engine.run(pkg.run.id);
  assert.ok(detail.some((d) => d.kind === "tool_call" && d.tool === "read_document" && d.readOnly === true));
  assert.equal(message(await call("read_document", { docId: "playbok" })), 'No document "playbok". Valid ids: contract, playbook.');
  assert.match(message(await call("read_document", { docId: "The Playbook" })), /use the id exactly as the context gives it, e\.g\. "playbook": not a title/);
});

test("reply_to_thread only posts in the run's own thread", async () => {
  const other = await mention();
  const { threadId, call } = await mention();
  assert.equal(message(await call("reply_to_thread", { threadId: other.threadId, body: "hi" })), `reply_to_thread cannot be applied: You can only reply in this run's own thread. Call it again with threadId "${threadId}" (thread.threadId from the context).`);
  assert.equal((await call("reply_to_thread", { threadId, body: "Done." })).status, "executed");
  assert.deepEqual(comments.filter((c) => c.threadId === threadId).map((c) => c.body), [HERO, "Done."]);
  assert.equal(comments.filter((c) => c.threadId === other.threadId).length, 1);
});

test("propose_edit: rules decide; a refused section refuses the call and says what may be sent again", async () => {
  rules.push({ docId: "contract", blockId: "s12", decision: "deny", note: "locked" });
  const { call } = await mention();
  const edits = [
    { find: "two (2) times the fees", replace: "the fees", rationale: "" },
    { find: "three (3) times the fees", replace: "the fees", rationale: "" },
  ];
  const denied = await call("propose_edit", { docId: "contract", edits });
  assert.equal(denied.status, "denied");
  assert.match((denied as { reason: string }).reason, /Nothing from this call was applied\. You may send the other edits again in a new propose_edit call, without the edits to §12 Indemnification\./);
  assert.equal((await call("propose_edit", { docId: "contract", edits: [edits[0]] })).status, "proposed");
  rules.length = 0;
});

test("propose_edit: a comment that asked for direct edits applies them where no rule applies", async () => {
  const { call } = await mention("@agent fix the law clause", "edit");
  const result = await call("propose_edit", { docId: "contract", edits: [{ find: "Governing Law is England", replace: "Governing Law is England and Wales", rationale: "" }] });
  assert.equal(result.status, "executed");
  assert.match(documents.get("contract")!.blocks[2]!.text, /England and Wales/);
});

test("propose_edit: problems with the quotes come back together, before any proposal exists", async () => {
  const { call } = await mention();
  const result = await call("propose_edit", {
    docId: "contract",
    edits: [
      { find: "13. Governing Law", replace: "13. Applicable Law", rationale: "" },
      { find: "13. Governing Law", replace: "13. Law", rationale: "" },
      { find: "material breach", replace: "material breach", rationale: "" },
      { find: "two (2) times the fees paid by Supplier", replace: "x", rationale: "" },
    ],
  });
  assert.equal(result.status, "error");
  assert.match(message(result), /Edit 3 of 4: replace is the same as find/);
  assert.match(message(result), /Edits 1 and 2 quote the same text in §13 Governing Law \(s13\)/);
  assert.match(message(result), /Edit 4 of 4: .* Closest text, in §7 Limitation of Liability \(s7\)/);
});

test("tasks: the agent works on the task it was tagged on, cannot close it, and hands out follow-ups", async () => {
  await board.comment(engine, "t_check", "@agent take this one", user);
  const { pkg, call } = await claim();
  assert.equal((pkg.context.task as { requestedBy: string }).requestedBy, user.id);
  assert.equal((await call("update_task", { taskId: "t_check", status: "in_progress", assignee: "agent" })).status, "executed");
  assert.equal((await call("update_task", { taskId: "t_check", status: "done" })).status, "denied");
  assert.match(message(await call("comment_on_task", { taskId: "t_other", body: "x" })), /only change the task you were tagged on/);
  assert.equal((await call("create_task", { parentId: "t_check", title: "Call the customer", body: "", assignee: "u_alex" })).status, "executed");
  assert.match(message(await call("create_task", { parentId: "t_check", title: "x", body: "", assignee: "u_nobody" })), /No person "u_nobody"/);
  assert.deepEqual(activity.filter((a) => a.kind === "change").map((a) => a.body), ["moved this to In progress and assigned it to Agent"]);
  assert.equal(tasks.find((t) => t.parentId === "t_check")?.assignee, "u_alex");
  assert.equal((await board.update(engine, "t_check", { status: "done" }, user)).status, "done");
});
