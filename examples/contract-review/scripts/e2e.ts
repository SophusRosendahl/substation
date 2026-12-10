/**
 * End-to-end check (CI): start `vite` with the mocked model on a fresh data
 * dir, post the hero comment, and assert the agent proposes edits to §7 and
 * §12, replies in the thread, and that approving applies both edits.
 */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";

const port = await new Promise<number>((resolve) => {
  const s = createServer().listen(0, () => {
    const p = (s.address() as { port: number }).port;
    s.close(() => resolve(p));
  });
});
const base = `http://localhost:${port}`;
const dataDir = mkdtempSync(path.join(os.tmpdir(), "agentos-e2e-"));
const viteBin = path.join(path.dirname(createRequire(import.meta.url).resolve("vite/package.json")), "bin/vite.js");
const dev = spawn(process.execPath, [viteBin, "--port", String(port), "--strictPort"], {
  env: { ...process.env, AGENTOS_MODEL: "mock", AGENTOS_DATA_DIR: dataDir },
  stdio: ["ignore", "inherit", "inherit"],
  detached: true,
});

const fail = (message: string): never => {
  console.error(`E2E FAILED: ${message}`);
  process.kill(-dev.pid!, "SIGTERM");
  process.exit(1);
};
async function until<T>(what: string, fn: () => Promise<T | undefined>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
  return fail(`timed out waiting for ${what}`);
}
const json = async (url: string, init?: RequestInit) => {
  const res = await fetch(`${base}${url}`, init);
  if (!res.ok) throw new Error(`${url}: ${res.status} ${await res.text()}`);
  return res.json();
};
const post = (url: string, body: unknown) => json(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

await until("dev server", () => json("/api/docs"));
const del = (url: string) => json(url, { method: "DELETE" });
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
  if ((await json("/agentos/proposals?target=doc:contract")).length) fail("a denied edit must not create a proposal");
  await del(`/api/rules/${lock.id}`);
  console.log("E2E: approval-rule scenario passed (deny rule -> agent refused with the rule's reason)");
}

// --- Scenario 1: the agent asks first (request_approval -> needs_input -> answer -> continuation run) ---
{
  const ask = await post("/api/comments", {
    docId: "contract",
    body: "@agent ask first: align this with our liability cap in the playbook",
    anchorBlockId: "s7",
    anchorText: "two (2) times the fees paid by Customer",
  });
  const question = await until("the agent's question in the thread", async () => {
    const list = (await json(`/agentos/approvals?target=thread:${ask.threadId}`)) as { id: string; status: string; options?: string[] }[];
    return list.find((a) => a.status === "pending");
  });
  await until("the first run to end needs_input", async () => {
    const [run] = (await json(`/agentos/runs?target=comment:${ask.id}`)) as { status: string }[];
    return run?.status === "needs_input" ? run : undefined;
  });
  if ((await json("/agentos/proposals?target=doc:contract")).length) fail("no proposal may exist before the answer");
  await post(`/agentos/approvals/${question.id}/answer`, { choice: question.options?.[0], by: { kind: "human", id: "ci" } });
  const proposal = await until("a proposal from the continuation run", async () => {
    const list = (await json("/agentos/proposals?target=doc:contract")) as { id: string; status: string; run: string }[];
    return list.find((p) => p.status === "pending");
  });
  const runs = (await json(`/agentos/runs?target=comment:${ask.id}`)) as { id: string; status: string; continues?: { approval: string } }[];
  if (runs.length !== 2 || runs[0]?.id !== proposal.run || runs[0]?.continues?.approval !== question.id) {
    fail(`expected the proposal to come from a continuation run of ${question.id}`);
  }
  // A rule added while the proposal is pending is enforced on approval.
  const lock = await post("/api/rules", { docId: "contract", blockId: "s12", decision: "deny", note: "Indemnities are locked" });
  const refused = await fetch(`${base}/agentos/proposals/${proposal.id}/approve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ by: { kind: "human", id: "ci" } }),
  });
  if (refused.status !== 403) fail(`approving against a new deny rule should be refused, got ${refused.status}: ${await refused.text()}`);
  await del(`/api/rules/${lock.id}`);
  await post(`/agentos/proposals/${proposal.id}/reject`, { by: { kind: "human", id: "ci" } });
  console.log("E2E: ask-first scenario passed (question -> needs_input -> answer -> continuation -> proposal)");
}

// --- Scenario 2: the hero comment ---
const comment = await post("/api/comments", {
  docId: "contract",
  body: "@agent align this with our liability cap in the playbook",
  anchorBlockId: "s7",
  anchorText: "two (2) times the fees paid by Customer",
});
const proposal = await until("a pending proposal on doc:contract", async () => {
  const list = (await json("/agentos/proposals?target=doc:contract")) as { id: string; status: string; input: { edits: unknown[] } }[];
  return list.find((p) => p.status === "pending");
});
if (proposal.input.edits.length !== 2) fail(`expected 2 edits (§7 and §12), got ${proposal.input.edits.length}`);
await until("the agent's reply in the thread", async () => {
  const comments = (await json("/api/docs/contract/comments")) as { threadId: string; authorId: string }[];
  return comments.find((c) => c.threadId === comment.threadId && c.authorId === "agent");
});
await until("the run to finish", async () => {
  const [run] = (await json(`/agentos/runs?target=comment:${comment.id}`)) as { status: string }[];
  return run?.status === "done" ? run : undefined;
});
const applied = await post(`/agentos/proposals/${proposal.id}/approve`, { by: { kind: "human", id: "ci" } });
if (applied.status !== "applied") fail(`approve returned status ${applied.status}`);
const doc = (await json("/api/docs/contract")) as { blocks: { id: string; text: string }[] };
const text = (id: string) => doc.blocks.find((b) => b.id === id)?.text ?? "";
if (!text("s7").includes("twelve (12) months") || text("s7").includes("two (2) times")) fail("§7 was not updated");
if (!text("s12").includes("limitation of liability in Section 7")) fail("§12 was not updated");

console.log("E2E PASSED: comment -> run -> proposal (§7 + §12) -> reply -> approve applied both edits");
process.kill(-dev.pid!, "SIGTERM");
process.exit(0);
