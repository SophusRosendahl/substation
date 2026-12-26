/**
 * The documents example, end to end: a comment without @agent wakes nothing, the agent asking first, the request
 * that edits §7 and §12, reads that log no event, editing directly, a follow-up comment while the agent works, and
 * "implement the first comment", where the agent acts on a comment that did not tag it.
 */
import { fail } from "node:assert/strict";
import { after, test } from "node:test";
import { startApp, type RunSummary } from "@substation-ai/engine/testing";

const app = await startApp(new URL("../examples/documents", import.meta.url));
after(() => app.stop());
const { json, post, until, events } = app;
const runsAbout = (commentId: string) => app.runs(`comment:${commentId}`);

test("documents: untagged comments, a question, tracked changes, a follow-up, and acting on another comment", async () => {
  await until("the dev server", () => json("/api/docs"));
  const hero = (body = "@agent cap liability at one year's fees, here and in §12") =>
    post("/api/comments", { docId: "contract", body, anchorBlockId: "s7", anchorText: "two (2) times the fees paid by Customer" });

  // --- A comment without @agent wakes nothing: no run is about it ---
  const plain = await post("/api/comments", { docId: "contract", body: "Make this 45 days, our customers pay late.", anchorBlockId: "s3", anchorText: "thirty (30) days" });
  await new Promise((r) => setTimeout(r, 500));
  if ((await runsAbout(plain.id)).length) fail("a comment that does not tag the agent must not start a run");
  console.log("  untagged scenario passed (a comment without @agent starts no run)");

  // --- Scenario 1: the agent asks first (request_approval -> needs_input -> answer -> continuation run) ---
  {
    const ask = await hero("@agent ask first: cap liability at one year's fees, here and in §12");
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
    await post(`/substation/proposals/${proposal.id}/reject`, { by: { kind: "human", id: "ci" } });
    console.log(`  ask-first scenario passed (question -> ${waitsInRun ? "answer in the same run" : "needs_input -> answer -> continuation"} -> proposal)`);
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
  // Reads are not changes: the run read the contract, and the log has no event for it.
  const read = (await app.detail(run.id)).find((d) => d.tool === "read_document");
  if (read?.result?.status !== "executed") fail(`the hero run should have read the contract, got: ${JSON.stringify(read)}`);
  const logged = (await events("doc:contract")).filter((e) => e.artifact === "doc:contract");
  if (logged.length) fail(`reading the contract must not log events, got: ${JSON.stringify(logged)}`);
  console.log("  reads scenario passed (read_document is in the run's detail, not in the log)");

  const applied = await post(`/substation/proposals/${proposal.id}/approve`, { by: { kind: "human", id: "ci" } });
  if (applied.status !== "applied") fail(`approve returned status ${applied.status}`);
  const doc = (await json("/api/docs/contract")) as { blocks: { id: string; text: string }[] };
  const text = (id: string) => doc.blocks.find((b) => b.id === id)?.text ?? "";
  if (!text("s7").includes("twelve (12) months") || text("s7").includes("two (2) times")) fail("§7 was not updated");
  if (!text("s12").includes("limitation of liability in Section 7")) fail("§12 was not updated");
  console.log("  hero scenario passed (comment -> run -> proposal (§7 + §12) -> reply -> approve applied both edits)");

  // --- Scenario 3: edit directly. Put the contract back first: the hero scenario changed it. ---
  {
    await post("/api/docs/contract/reset", {});
    const c = await post("/api/comments", {
      docId: "contract", body: "@agent cap liability at one year's fees, here and in §12", mode: "edit",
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
    console.log("  edit-directly scenario passed (edit mode -> applied with no proposal -> reply says so)");
  }

  // --- Scenario 4: a follow-up comment while the agent works. Put the contract back first. ---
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
      const thread = [...(await runsAbout(c.id)), ...(await runsAbout(f.id))] as (RunSummary & { inputs: number[] })[];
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
    console.log(`  follow-up scenario passed (a comment while the agent works -> ${midRun ? "the same run answers it" : "the next run answers it"}: "${ack.body.slice(0, 40)}…")`);
  }

  // --- Scenario 5: "implement the first comment": the agent reads the comment that did not tag it, and acts on it ---
  {
    await post("/api/docs/contract/reset", {});
    const c = await post("/api/comments", { docId: "contract", body: "@agent implement the first comment" });
    const proposal = await until("a proposal for §3", async () => {
      const list = (await json("/substation/proposals?target=doc:contract")) as { id: string; status: string; input: { edits: { find: string; replace: string }[] } }[];
      return list.find((p) => p.status === "pending");
    });
    const [edit] = proposal.input.edits;
    if (!edit?.find.startsWith("thirty (30) days") || !edit.replace.startsWith("forty-five (45) days")) fail(`expected thirty (30) days -> forty-five (45) days, got ${JSON.stringify(proposal.input.edits)}`);
    const reply = await until("the agent's reply", async () => {
      const comments = (await json("/api/docs/contract/comments")) as { threadId: string; authorId: string; body: string }[];
      return comments.find((x) => x.threadId === c.threadId && x.authorId === "agent");
    });
    await post(`/substation/proposals/${proposal.id}/approve`, { by: { kind: "human", id: "ci" } });
    const doc = (await json("/api/docs/contract")) as { blocks: { id: string; text: string }[] };
    if (!doc.blocks.find((b) => b.id === "s3")?.text.includes("forty-five (45) days")) fail("§3 was not updated");
    console.log(`  implement-the-first-comment scenario passed (other_comments -> proposal for §3 -> "${reply.body.slice(0, 40)}…")`);
  }
});
