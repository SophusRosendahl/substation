/**
 * End-to-end check (CI): start the demo's server (server.ts, in development) with the mocked model on a fresh data
 * dir and run the demo's scenarios over HTTP:
 * 0. a deny rule refuses the edit: no proposal, and the agent says why;
 * 1. ask first: question -> needs_input -> answer -> continuation -> proposal,
 *    and a rule added meanwhile is enforced on approval;
 * 2. the hero comment: proposal for §7 and §12, reply, approve applies both;
 *    reading the playbook logged no event (reads are not changes);
 * 3. edit directly: the same comment in "edit" mode applies both edits with
 *    no proposal, and the reply says so;
 * 4. a ticket: @agent on a task moves it to Ready for review, back to the requester,
 *    with a comment; then @agent creates follow-ups assigned to people.
 * With E2E_APP=shifts it runs the shifts demo (examples/shifts): the chat covers a day off,
 * a note asks for a swap (a proposal), and a note asks for someone over their hours (refused).
 * With E2E_APP=tickets it runs the tickets demo (examples/tickets): @agent on a
 * ticket takes it, comments and hands it back; a plain comment starts nothing.
 * With E2E_APP=quotes it runs the quotes demo instead (examples/quotes): intake
 * with a missing field, an @agent comment that fills it, an offer whose
 * discount needs a second sign-off, a comment that lowers it, and the PDF.
 * PORT picks the port (default: a free one). The dev server and its worker
 * are stopped on every exit path.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const port =
  Number(process.env.PORT) ||
  (await new Promise<number>((resolve) => {
    const s = createServer().listen(0, () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  }));
const base = `http://localhost:${port}`;
const app = process.env.E2E_APP ?? "contract-review";
const demo = fileURLToPath(new URL(`../examples/${app}`, import.meta.url));
const dataDir = mkdtempSync(path.join(os.tmpdir(), "substation-e2e-"));
const dev = spawn(process.execPath, ["--import", "tsx", "--no-warnings", "server.ts"], {
  // A short pause per model step, so the follow-up scenario can comment while a run works.
  cwd: demo,
  env: { ...process.env, SUBSTATION_MODEL: "mock", SUBSTATION_MOCK_DELAY_MS: "200", SUBSTATION_DATA_DIR: dataDir, PORT: String(port) },
  stdio: ["ignore", "inherit", "inherit"],
  detached: true, // its own process group, with the worker it starts
});

// Stop the server and its worker however this script ends.
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  try {
    process.kill(-dev.pid!, "SIGTERM");
  } catch {
    // already gone
  }
};
process.on("exit", stop);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => fail(`interrupted by ${signal}`));
process.on("uncaughtException", (err) => fail(err.stack ?? String(err)));
dev.on("exit", (code, signal) => {
  if (!stopping) fail(`the dev server exited (${signal ?? `code ${code}`}) before the scenarios finished; its output is above.`);
});

function fail(message: string): never {
  console.error(`E2E FAILED: ${message}\nData dir kept for inspection: ${dataDir}`);
  stop();
  process.exit(1);
}

async function until<T>(what: string, fn: () => Promise<T | undefined>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
      last = undefined;
    } catch (err) {
      last = err;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return fail(`timed out after ${ms / 1000} s waiting for ${what}${last ? ` (last error: ${(last as Error).message})` : ""}`);
}

const json = async (url: string, init?: RequestInit) => {
  const res = await fetch(`${base}${url}`, init);
  if (!res.ok) throw new Error(`${url}: ${res.status} ${await res.text()}`);
  return res.json();
};
const post = (url: string, body: unknown, user = "u_sam") => json(url, { method: "POST", headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify(body) });
const del = (url: string) => json(url, { method: "DELETE" });

type Run = { id: string; status: string; continues?: { approval: string } };
type Detail = { kind: string; tool?: string; result?: { status: string; reason?: string } }[];
const runsAbout = (commentId: string) => json(`/substation/runs?target=comment:${commentId}`) as Promise<Run[]>;
const detailOf = async (runId: string) => ((await json(`/substation/runs/${runId}`)) as { detail: Detail }).detail;

/** The logged events for an artifact: the SSE backlog up to `event: ready`. */
async function events(target: string): Promise<{ artifact: string; change: string }[]> {
  const abort = new AbortController();
  const res = await fetch(`${base}/substation/events/stream?target=${encodeURIComponent(target)}&after=0`, { signal: abort.signal });
  if (!res.ok || !res.body) throw new Error(`events of ${target}: ${res.status}`);
  const found: { artifact: string; change: string }[] = [];
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
        const message = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (/^event: ready/m.test(message)) return found;
        const data = /^data: (.*)$/m.exec(message)?.[1];
        if (data) found.push(JSON.parse(data));
      }
    }
    throw new Error(`the stream for ${target} ended before "event: ready"`);
  } finally {
    abort.abort();
  }
}

async function scenarios() {
  await until("the dev server", () => json("/api/docs"));
  const hero = (body = "@agent align this with our liability cap in the playbook") =>
    post("/api/comments", { docId: "contract", body, anchorBlockId: "s7", anchorText: "two (2) times the fees paid by Customer" });

  // --- Scenario 0: an approval rule denies the edit; the agent is told why and says so ---
  {
    const lock = await post("/api/rules", { docId: "contract", blockId: "s12", decision: "deny", note: "Indemnities are locked" });
    const c = await hero();
    const reply = await until("the agent's reply after a denied edit", async () => {
      const comments = (await json("/api/docs/contract/comments")) as { threadId: string; authorId: string; body: string }[];
      return comments.find((x) => x.threadId === c.threadId && x.authorId === "agent");
    });
    if (!reply.body.includes("Indemnities are locked")) fail(`the reply should give the rule's reason, got: ${reply.body}`);
    if ((await json("/substation/proposals?target=doc:contract")).length) fail("a denied edit must not create a proposal");
    const [run] = await until("the denied run to end", async () => {
      const runs = await runsAbout(c.id);
      return runs[0]?.status === "done" ? runs : undefined;
    });
    const call = (await detailOf(run!.id)).find((d) => d.tool === "propose_edit");
    if (call?.result?.status !== "denied" || !call.result.reason?.includes("Nothing from this call was applied")) {
      fail(`the run's detail should record the refused propose_edit and say nothing was applied, got: ${JSON.stringify(call)}`);
    }
    await del(`/api/rules/${lock.id}`);
    console.log("E2E: approval-rule scenario passed (deny rule -> nothing applied, agent gave the rule's reason)");
  }

  // --- Scenario 1: the agent asks first (request_approval -> needs_input -> answer -> continuation run) ---
  {
    const ask = await hero("@agent ask first: align this with our liability cap in the playbook");
    // Asked without a target, so the question shows at the comment that started the run.
    const question = await until("the agent's question", async () => {
      const list = (await json(`/substation/approvals?target=comment:${ask.id}`)) as { id: string; status: string; options?: string[] }[];
      return list.find((a) => a.status === "pending");
    });
    // Pi ends the run to wait (needs_input; the answer starts a continuation run).
    // The Claude Agent SDK waits inside the run (AskUserQuestion), which carries on.
    // Harnesses with their own ask tool (Claude Agent SDK, Hermes) wait for the answer in the run; Pi ends it needs_input.
    const waitsInRun = process.env.SUBSTATION_HARNESS === "claude-agent" || process.env.SUBSTATION_HARNESS === "hermes";
    await until(waitsInRun ? "the run to wait for the answer" : "the first run to end needs_input", async () => {
      const [run] = await runsAbout(ask.id);
      return run?.status === (waitsInRun ? "awaiting_approval" : "needs_input") ? run : undefined;
    });
    if ((await json("/substation/proposals?target=doc:contract")).length) fail("no proposal may exist before the answer");
    await post(`/substation/approvals/${question.id}/answer`, { choice: question.options?.[0], by: { kind: "human", id: "ci" } });
    const proposal = await until("a proposal from the continuation run", async () => {
      const list = (await json("/substation/proposals?target=doc:contract")) as { id: string; status: string; run: string }[];
      return list.find((p) => p.status === "pending");
    });
    const runs = await runsAbout(ask.id);
    if (waitsInRun ? runs.length !== 1 || runs[0]?.id !== proposal.run : runs.length !== 2 || runs[0]?.id !== proposal.run || runs[0]?.continues?.approval !== question.id) {
      fail(`expected the proposal to come from ${waitsInRun ? "the run that asked" : `a continuation run of ${question.id}`}, got runs ${JSON.stringify(runs)}`);
    }
    // A rule added while the proposal is pending is enforced on approval.
    const lock = await post("/api/rules", { docId: "contract", blockId: "s12", decision: "deny", note: "Indemnities are locked" });
    const refused = await fetch(`${base}/substation/proposals/${proposal.id}/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ by: { kind: "human", id: "ci" } }),
    });
    if (refused.status !== 403) fail(`approving against a new deny rule should be refused, got ${refused.status}: ${await refused.text()}`);
    await del(`/api/rules/${lock.id}`);
    await post(`/substation/proposals/${proposal.id}/reject`, { by: { kind: "human", id: "ci" } });
    console.log(`E2E: ask-first scenario passed (question -> ${waitsInRun ? "answer in the same run" : "needs_input -> answer -> continuation"} -> proposal)`);
  }

  // --- Scenario 2: the hero comment ---
  const comment = await hero();
  const proposal = await until("a pending proposal on doc:contract", async () => {
    const list = (await json("/substation/proposals?target=doc:contract")) as { id: string; status: string; input: { edits: unknown[] } }[];
    return list.find((p) => p.status === "pending");
  });
  if (proposal.input.edits.length !== 2) fail(`expected 2 edits (§7 and §12), got ${proposal.input.edits.length}`);
  await until("the agent's reply in the thread", async () => {
    const comments = (await json("/api/docs/contract/comments")) as { threadId: string; authorId: string }[];
    return comments.find((c) => c.threadId === comment.threadId && c.authorId === "agent");
  });
  const run = await until("the run to finish", async () => {
    const [latest] = await runsAbout(comment.id);
    return latest?.status === "done" ? latest : undefined;
  });
  const applied = await post(`/substation/proposals/${proposal.id}/approve`, { by: { kind: "human", id: "ci" } });
  if (applied.status !== "applied") fail(`approve returned status ${applied.status}`);
  const doc = (await json("/api/docs/contract")) as { blocks: { id: string; text: string }[] };
  const text = (id: string) => doc.blocks.find((b) => b.id === id)?.text ?? "";
  if (!text("s7").includes("twelve (12) months") || text("s7").includes("two (2) times")) fail("§7 was not updated");
  if (!text("s12").includes("limitation of liability in Section 7")) fail("§12 was not updated");
  console.log("E2E: hero scenario passed (comment -> run -> proposal (§7 + §12) -> reply -> approve applied both edits)");

  // Reads are not changes: every run read the playbook, and the log has no event for it.
  const read = (await detailOf(run.id)).find((d) => d.tool === "read_document");
  if (read?.result?.status !== "executed") fail(`the hero run should have read the playbook, got: ${JSON.stringify(read)}`);
  const logged = await events("doc:playbook");
  if (logged.length) fail(`reading the playbook must not log events, got: ${JSON.stringify(logged)}`);
  console.log("E2E: reads scenario passed (read_document is in the run's detail, not in the log)");

  // --- Scenario 3: edit directly. Put the contract back first: the hero scenario changed it. ---
  {
    await post("/api/docs/contract/reset", {});
    const c = await post("/api/comments", {
      docId: "contract", body: "@agent align this with our liability cap in the playbook", mode: "edit",
      anchorBlockId: "s7", anchorText: "two (2) times the fees paid by Customer",
    });
    const reply = await until("the agent's reply after a direct edit", async () => {
      const comments = (await json("/api/docs/contract/comments")) as { threadId: string; authorId: string; body: string }[];
      return comments.find((x) => x.threadId === c.threadId && x.authorId === "agent");
    });
    if (!/directly/.test(reply.body)) fail(`the reply should say the edits were made directly, got: ${reply.body}`);
    const pending = ((await json("/substation/proposals?target=doc:contract")) as { status: string }[]).filter((p) => p.status === "pending");
    if (pending.length) fail("a direct edit must not leave a proposal");
    const edited = (await json("/api/docs/contract")) as { blocks: { id: string; text: string }[] };
    if (!edited.blocks.find((b) => b.id === "s7")?.text.includes("twelve (12) months")) fail("§7 was not edited directly");
    console.log("E2E: edit-directly scenario passed (edit mode -> applied with no proposal -> reply says so)");
  }

  // --- Scenario 4: tickets. The agent works one and updates it, then assigns follow-ups to people. ---
  {
    type Task = { id: string; status: string; assignee?: string; parentId?: string; createdBy: string };
    type Activity = { authorId: string; kind: string; body: string };
    const agentComments = async () => ((await json("/api/tasks/t_check/activity")) as Activity[]).filter((a) => a.authorId === "agent" && a.kind === "comment");
    await post("/api/tasks/t_check/comments", { body: "@agent take this one" });
    await until("the agent to move the ticket to Ready for review, back to Sam", async () => {
      const task = ((await json("/api/tasks")) as Task[]).find((t) => t.id === "t_check");
      return task?.status === "in_review" && task.assignee === "u_demo" ? task : undefined;
    });
    const [finding] = await until("the agent's comment on the ticket", async () => ((await agentComments()).length ? agentComments() : undefined));
    if (!/§7/.test(finding!.body) || !/§12/.test(finding!.body)) fail(`the agent's comment should name §7 and §12, got: ${finding!.body}`);
    const changes = ((await json("/api/tasks/t_check/activity")) as Activity[]).filter((a) => a.authorId === "agent" && a.kind === "change");
    if (changes.length !== 2) fail(`expected two changes by the agent in the activity, got: ${JSON.stringify(changes)}`);
    console.log("E2E: ticket scenario passed (@agent on a task -> In progress -> Ready for review, assigned back -> comment)");

    await post("/api/tasks/t_check/comments", { body: "@agent create the follow-ups and assign them" });
    const followUps = await until("the agent's follow-ups", async () => {
      const list = ((await json("/api/tasks")) as Task[]).filter((t) => t.parentId === "t_check" && t.createdBy === "agent");
      return list.length === 3 && (await agentComments()).length === 2 ? list : undefined;
    });
    const parent = ((await json("/api/tasks")) as Task[]).find((t) => t.id === "t_check");
    if (parent?.status !== "in_review" || parent.assignee !== "u_demo") fail(`expected the ticket Ready for review, back to Sam; got: ${JSON.stringify(parent)}`);
    const mine = followUps.filter((t) => t.assignee === "u_demo").length;
    if (mine !== 2 || !followUps.some((t) => t.assignee === "u_alex")) fail(`expected two follow-ups for Sam and one for Alex, got: ${JSON.stringify(followUps)}`);
    console.log("E2E: assign-work scenario passed (@agent -> three follow-ups: two for Sam, one for Alex; ticket Ready for review)");
  }

  // --- Scenario 5: a follow-up comment while the agent works. Put the contract back first. ---
  {
    await post("/api/docs/contract/reset", {});
    const c = await hero();
    for (let i = 0; i < 400 && (await runsAbout(c.id))[0]?.status !== "running"; i++) await new Promise((r) => setTimeout(r, 25));
    if ((await runsAbout(c.id))[0]?.status !== "running") fail("the run never showed as running, so the follow-up could not arrive mid-run");
    const f = await post("/api/comments", { docId: "contract", threadId: c.threadId, body: "@agent also keep the wording short" });
    const ack = await until("the agent's answer to the follow-up", async () => {
      const comments = (await json("/api/docs/contract/comments")) as { threadId: string; authorId: string; body: string }[];
      return comments.find((x) => x.threadId === c.threadId && x.authorId === "agent" && x.body.includes("keep the wording short"));
    });
    const runs = await until("the runs of the thread to end", async () => {
      // A run is about the comment that started it: the first one, and the follow-up if it got a run of its own.
      const thread = [...(await runsAbout(c.id)), ...(await runsAbout(f.id))] as (Run & { inputs: number[] })[];
      return thread.length && thread.every((r) => ["done", "failed"].includes(r.status)) ? thread : undefined;
    });
    // Pi, the Claude Agent SDK and Hermes take new input mid-run; the NeMo Agent Toolkit gets it in the next run.
    const midRun = process.env.SUBSTATION_HARNESS !== "nat";
    if (midRun && (runs.length !== 1 || runs[0]!.inputs.length !== 2 || runs[0]!.status !== "done")) {
      fail(`expected one run that handled both comments, got: ${JSON.stringify(runs.map((r) => ({ status: r.status, inputs: r.inputs })))}`);
    }
    if (!midRun && runs.length !== 2) fail(`expected the follow-up in a second run, got ${runs.length} runs`);
    const pending = ((await json("/substation/proposals?target=doc:contract")) as { id: string; status: string }[]).filter((p) => p.status === "pending");
    for (const p of pending) await post(`/substation/proposals/${p.id}/reject`, { by: { kind: "human", id: "ci" } });
    console.log(`E2E: follow-up scenario passed (a comment while the agent works -> ${midRun ? "the same run answers it" : "the next run answers it"}: "${ack.body.slice(0, 40)}…")`);
  }
}

/** The quotes demo: one quote from the example email through intake, offer and PDF, with sign-offs by Sam and Lena. */
async function quoteScenarios() {
  type Step = { name: string; status: string; fields: Record<string, { value: string | null }>; data?: any; signOffs: string[]; pending: string[] };
  type Quote = { id: string; steps: Step[]; comments: { step: string; authorId: string; body: string }[] };
  const example = (await until("the dev server", () => json("/api/example"))) as { title: string; request: string };
  const { id } = (await post("/api/quotes", example)) as { id: string };
  const quote = () => json(`/api/quotes/${id}`) as Promise<Quote>;
  /** Waits for a step to be in review again after `after` comments by the agent on it. */
  const inReview = (name: string, after: number) =>
    until(`the ${name} step in review`, async () => {
      const q = await quote();
      const step = q.steps.find((s) => s.name === name)!;
      return step.status === "review" && q.comments.filter((c) => c.step === name && c.authorId === "agent").length > after ? { q, step } : undefined;
    });

  let { q, step } = await inReview("intake", 0);
  if (step.fields.company?.value !== "Nordlys Design AS" || step.fields.deliveryAddress?.value !== null) fail(`intake fields: ${JSON.stringify(step.fields)}`);
  if (!/delivery address is missing/.test(q.comments.at(-1)!.body)) fail(`the agent's summary should name the missing address: ${q.comments.at(-1)!.body}`);
  await post(`/api/steps/${id}-intake/comments`, { body: "@agent the delivery address is Storgata 12, 0155 Oslo" });
  ({ step } = await inReview("intake", 1));
  if (step.fields.deliveryAddress?.value !== "Storgata 12, 0155 Oslo" || step.fields.company?.value !== "Nordlys Design AS") fail(`the comment should fill the address only: ${JSON.stringify(step.fields)}`);
  console.log("E2E: quote intake passed (email -> fields, address missing -> @agent comment fills it)");

  await post(`/api/steps/${id}-intake/approve`, {});
  ({ step } = await inReview("offer", 0));
  if (step.data?.net !== 40_639.2 || [...step.pending].sort().join() !== "u_lena,u_sam") fail(`expected an 18% desk discount signed off by Sam and Lena, got: ${JSON.stringify(step)}`);
  await post(`/api/steps/${id}-offer/approve`, {});
  if ((await quote()).steps[1]!.status !== "review") fail("one of two sign-offs must not approve the offer");
  await post(`/api/steps/${id}-offer/comments`, { body: "@agent make the desk discount 15%" });
  ({ step } = await inReview("offer", 1));
  if (step.data?.net !== 41_496 || step.pending.join() !== "u_sam" || step.signOffs.length) fail(`expected 15% and only Sam to sign off again, got: ${JSON.stringify(step)}`);
  const refused = await fetch(`${base}/api/steps/${id}-offer/approve`, { method: "POST", headers: { "content-type": "application/json", "x-user": "u_lena" }, body: "{}" });
  if (refused.status !== 403) fail(`Lena's sign-off is not needed at 15%, so it should be refused; got ${refused.status}`);
  await post(`/api/steps/${id}-offer/approve`, {});
  console.log("E2E: quote offer passed (18% -> Sam and Lena sign off; @agent 15% -> only Sam)");

  ({ step } = await inReview("pdf", 0));
  const pdf = await fetch(`${base}/api/quotes/${id}/pdf/1`);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  if (pdf.headers.get("content-type") !== "application/pdf" || bytes.subarray(0, 5).toString() !== "%PDF-") fail(`expected the quote PDF, got ${pdf.status} ${pdf.headers.get("content-type")}`);
  await post(`/api/steps/${id}-pdf/approve`, {});
  if ((await quote()).steps.some((s) => s.status !== "approved")) fail("every step should be approved");
  console.log("E2E: quote PDF passed (make_pdf -> PDF v1 -> approved: quote done)");
}

/**
 * The shifts demo: a café's week. The chat covers a day off (applied at once), a note on a shift asks for a swap
 * (a proposal the manager accepts), and a note asks for someone over their hours (refused, with who could take it).
 */
async function shiftScenarios() {
  type Shift = { id: string; person: string | null; notes: { author: string; body: string }[] };
  type Week = { shifts: Shift[]; people: { name: string; hours: number; off: string[] }[]; chat: { author: string; body: string }[] };
  const sam = { kind: "human", id: "u_sam", name: "Sam" };
  const week = () => json("/api/schedule") as Promise<Week>;
  const shift = async (id: string) => (await week()).shifts.find((s) => s.id === id)!;
  // What the page does: save through the app's API, then record the change in the event log (useAgentic).
  const say = async (path: string, change: string, body: string, tags = false) => {
    const saved = (await post(path, { body })) as { id: string };
    await post("/substation/events", { artifact: "schedule:week", change, actor: sam, ref: saved.id, ...(tags ? { meta: { mentionsAgent: true } } : {}) });
  };
  await until("the dev server", week);

  await say("/api/chat", "messaged", "Maria is out Thursday, cover her shift");
  const reply = await until("the agent's reply in the chat", async () => (await week()).chat.find((m) => m.author === "Agent"));
  const covered = await week();
  if (!covered.people.find((p) => p.name === "Maria")?.off.includes("thu")) fail("expected Maria off on Thursday");
  if ((await shift("thu_morning_counter")).person !== "Jonas") fail(`expected Jonas on Thursday morning, got: ${reply.body}`);
  const run = await until("the chat's run done", async () => ((await json("/substation/runs?target=schedule:week")) as Run[]).find((r) => r.status === "done"));
  const calls = (await detailOf(run.id)).filter((d) => d.kind === "tool_call").map((d) => `${d.tool}:${d.result?.status}`);
  for (const expected of ["set_time_off:executed", "find_available:executed", "assign_shift:executed", "reply_in_chat:executed"]) {
    if (!calls.includes(expected)) fail(`expected ${expected} in the run, got: ${calls.join(", ")}`);
  }
  console.log("E2E: shifts chat passed (Maria is out Thursday -> time off -> find cover -> Jonas takes the shift -> reply)");

  // Taking a shift from someone who can work it waits for the manager.
  await say("/api/shifts/tue_evening_counter/notes", "noted", "Jonas asked about this one");
  await say("/api/shifts/tue_evening_counter/notes", "noted", "@agent find someone to swap", true);
  const proposal = await until("a proposal for the swap", async () => ((await json("/substation/proposals?target=schedule:week")) as { id: string; status: string; input: { person?: string } }[]).find((p) => p.status === "pending"));
  if ((await shift("tue_evening_counter")).person !== "Jonas") fail("the shift must stay with Jonas until the manager accepts");
  await post(`/substation/proposals/${proposal.id}/approve`, { by: sam });
  if ((await shift("tue_evening_counter")).person !== proposal.input.person) fail("accepting the proposal should move the shift");
  console.log(`E2E: shifts swap passed (@agent find someone to swap -> proposal -> accepted -> ${proposal.input.person} has the shift)`);

  // Nobody goes over their hours: refused, and the agent says who could take it.
  await say("/api/shifts/sat_evening_counter/notes", "noted", "@agent give this one to Lena anyway", true);
  const note = await until("the agent's note on the refusal", async () => (await shift("sat_evening_counter")).notes.find((n) => n.author === "Agent"));
  if (!/over their 32/.test(note.body)) fail(`expected the hours rule as the reason, got: ${note.body}`);
  if ((await shift("sat_evening_counter")).person !== null) fail("the refused shift must stay open");
  if (((await json("/substation/runs?target=schedule:week")) as Run[]).length !== 3) fail("expected three runs: the note without @agent starts none");
  console.log("E2E: shifts refusal passed (@agent give this one to Lena anyway -> refused: over her hours -> says who could)");
}

/** The tickets demo: a comment that tags @agent makes the agent take the ticket, comment and hand it back. */
async function ticketScenarios() {
  type Ticket = { id: string; status: string; assignee: string; comments: { id: string; author: string; body: string }[] };
  await until("the dev server", () => json("/api/tickets"));
  // What the page does: save the comment through the app's API, then record it in the event log (useAgentic).
  const comment = (await post("/api/tickets/t_1/comments", { body: "@agent take this one" })) as { id: string };
  await post("/substation/events", { artifact: "ticket:t_1", change: "commented", actor: { kind: "human", id: "u_sam", name: "Sam" }, ref: comment.id, meta: { mentionsAgent: true } });
  const ticket = await until("the ticket handed back in review", async () => {
    const t = (await json("/api/tickets/t_1")) as Ticket;
    return t.status === "in_review" ? t : undefined;
  });
  if (ticket.assignee !== "Sam" || !ticket.comments.some((c) => c.author === "Agent")) fail(`expected the ticket back with Sam and a comment by the agent, got: ${JSON.stringify(ticket)}`);
  const run = await until("the run done", async () => ((await json("/substation/runs?target=ticket:t_1")) as Run[]).find((r) => r.status === "done"));
  const calls = (await detailOf(run.id)).filter((d) => d.kind === "tool_call").map((d) => `${d.tool}:${d.result?.status}`);
  if (calls.filter((c) => c === "update_ticket:executed").length !== 2) fail(`expected the agent to take the ticket and hand it back, got: ${calls.join(", ")}`);
  // A comment that does not tag the agent starts nothing.
  const plain = (await post("/api/tickets/t_2/comments", { body: "Any news?" })) as { id: string };
  await post("/substation/events", { artifact: "ticket:t_2", change: "commented", actor: { kind: "human", id: "u_sam", name: "Sam" }, ref: plain.id });
  if (((await json("/substation/runs?target=ticket:t_2")) as Run[]).length) fail("a comment without @agent must not start a run");
  console.log("E2E: tickets passed (@agent on a ticket -> in progress -> comment -> in review, back to Sam)");

  // Story 2: closing a ticket is a person's call. The agent's change waits as a proposal until someone accepts it.
  const tag = async (ticketId: string, body: string) => {
    const saved = (await post(`/api/tickets/${ticketId}/comments`, { body })) as { id: string };
    await post("/substation/events", { artifact: `ticket:${ticketId}`, change: "commented", actor: { kind: "human", id: "u_sam", name: "Sam" }, ref: saved.id, meta: { mentionsAgent: true } });
  };
  type Pending = { id: string; status: string; input: { status?: string } };
  await tag("t_2", "@agent close this, it shipped last week");
  const proposal = await until("a proposal to close the ticket", async () => ((await json("/substation/proposals?target=ticket:t_2")) as Pending[]).find((p) => p.status === "pending"));
  if (proposal.input.status !== "done") fail(`expected a proposal to move the ticket to done, got: ${JSON.stringify(proposal.input)}`);
  if (((await json("/api/tickets/t_2")) as Ticket).status === "done") fail("the ticket must not be closed before a person accepts");
  await post(`/substation/proposals/${proposal.id}/approve`, { by: { kind: "human", id: "u_sam", name: "Sam" } });
  if (((await json("/api/tickets/t_2")) as Ticket).status !== "done") fail("accepting the proposal should close the ticket");
  console.log("E2E: tickets approval passed (@agent close this -> proposal -> a person accepts -> done)");

  // Story 3: the agent asks before it acts, and the answer continues the work.
  await tag("t_3", "@agent take this one, and ask me who should review it");
  const question = await until("the agent's question", async () => ((await json("/substation/approvals?target=ticket:t_3")) as { id: string; status: string; options?: string[] }[]).find((a) => a.status === "pending"));
  if (question.options?.join() !== "Sam,Alex") fail(`expected the reviewers as options, got: ${JSON.stringify(question.options)}`);
  await post(`/substation/approvals/${question.id}/answer`, { choice: "Alex", by: { kind: "human", id: "u_sam", name: "Sam" } });
  const reviewed = await until("the ticket in review with the reviewer the person chose", async () => {
    const t = (await json("/api/tickets/t_3")) as Ticket;
    return t.status === "in_review" ? t : undefined;
  });
  if (reviewed.assignee !== "Alex") fail(`expected the ticket with Alex, as answered, got: ${reviewed.assignee}`);
  console.log("E2E: tickets question passed (@agent ... ask me -> question -> answer -> in review with Alex)");
}

try {
  await (app === "quotes" ? quoteScenarios() : app === "tickets" ? ticketScenarios() : app === "shifts" ? shiftScenarios() : scenarios());
} catch (err) {
  fail((err as Error).stack ?? String(err));
}
console.log("E2E PASSED");
stop();
await new Promise((resolve) => {
  dev.once("exit", resolve);
  setTimeout(resolve, 5000).unref();
});
rmSync(dataDir, { recursive: true, force: true });
process.exit(0);
