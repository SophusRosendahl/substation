/** The app's own API over HTTP: validation, @agent mentions, and the events it records. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { LogEvent } from "@agentos/core";

const dataDir = mkdtempSync(path.join(os.tmpdir(), "agentos-api-"));
process.env.AGENTOS_DATA_DIR = dataDir;
const { api, MENTION } = await import("../server/api.js");
const { engine } = await import("../agent/engine.js");

const server = createServer((req, res) => api(req, res)).listen(0);
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://localhost:${(server.address() as AddressInfo).port}`;
after(() => {
  server.close();
  engine.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function post(url: string, body: unknown, contentType = "application/json") {
  const res = await fetch(`${base}${url}`, { method: "POST", headers: { "content-type": contentType }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
const anchor = { anchorBlockId: "s7", anchorText: "two (2) times the fees paid by Customer" };

/** Events routed to an artifact while `fn` runs. */
async function eventsFor(target: `${string}:${string}`, fn: () => Promise<unknown>): Promise<LogEvent[]> {
  const seen: LogEvent[] = [];
  const unsubscribe = engine.subscribe([target], (e) => seen.push(e));
  await fn();
  unsubscribe();
  return seen;
}

test("@agent must be a word of its own", () => {
  for (const body of ["@agent align this", "Please @agent, align this", "Can you do it @agent.", "line one\n@AGENT align"]) assert.match(body, MENTION);
  for (const body of ["FYI I cc'd legal-ops@agent.example.com on this.", "@agentos is the framework", "no mention"]) assert.doesNotMatch(body, MENTION);
});

test("a new comment is recorded on the document's stream, and only a real mention starts a run", async () => {
  let created: any;
  const events = await eventsFor("doc:contract", async () => {
    created = (await post("/api/comments", { docId: "contract", body: "@agent align this with the playbook", ...anchor })).body;
  });
  assert.deepEqual(
    events.filter((e) => e.artifact.startsWith("comment:")).map((e) => ({ artifact: e.artifact, change: e.change, meta: e.meta })),
    [{ artifact: `comment:${created.id}`, change: "created", meta: { mentionsAgent: true, target: "doc:contract", thread: `thread:${created.id}` } }],
  );
  assert.equal((await engine.runs(`comment:${created.id}`)).length, 1);

  const email = (await post("/api/comments", { docId: "contract", threadId: created.threadId, body: "FYI I cc'd legal-ops@agent.example.com." })).body;
  assert.equal(email.threadId, created.threadId);
  assert.deepEqual(await engine.runs(`comment:${email.id}`), []);
});

test("a comment keeps the mode it was asked in; a reply takes its thread's", async () => {
  const root = (await post("/api/comments", { docId: "contract", body: "@agent align this", mode: "edit", ...anchor })).body;
  assert.equal(root.mode, "edit");
  const reply = (await post("/api/comments", { docId: "contract", threadId: root.threadId, body: "@agent and §12 too", mode: "suggest" })).body;
  assert.equal(reply.mode, "edit");
  assert.equal((await post("/api/comments", { docId: "contract", body: "@agent hi", ...anchor })).body.mode, "suggest", "suggest is the default");
});

test("comment bodies are validated, and each error states the fix", async () => {
  const cases: [unknown, number, RegExp][] = [
    [{ docId: "contract" }, 400, /^body: .+\. Send \{ docId, body \}/],
    [{ docId: "contract", body: "   " }, 400, /^body: /],
    [{ docId: "nope", body: "@agent fix it" }, 400, /^No document "nope"\. Valid ids: contract, playbook\.$/],
    [{ docId: "playbook", threadId: "c_missing", body: "hi" }, 400, /^No thread c_missing in document playbook\. Omit threadId to start a new thread\.$/],
    [{ docId: "contract", body: "hi", anchorBlockId: "s99" }, 400, /^No section s99 in Master Services Agreement — Northwind Ltd\. Use a block id from GET \/api\/docs\/contract\.$/],
    [{ docId: "contract", body: "hi", anchorBlockId: "s7", anchorText: "not in §7" }, 400, /^anchorText is not in section s7\./],
    [{ docId: "contract", body: "hi", anchorText: "two (2) times" }, 400, /^anchorText needs anchorBlockId/],
    [[], 400, /^\(input\): .+\. Send \{ docId, body \}/],
  ];
  for (const [body, status, error] of cases) {
    const res = await post("/api/comments", body);
    assert.equal(res.status, status, JSON.stringify(body));
    assert.match(res.body.error, error, JSON.stringify(body));
  }
});

test("a reply must stay in its document's thread", async () => {
  const root = (await post("/api/comments", { docId: "contract", body: "Looks off", ...anchor })).body;
  const res = await post("/api/comments", { docId: "playbook", threadId: root.threadId, body: "reply" });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /Omit threadId to start a new thread/);
});

test("bodies must be JSON sent as application/json", async () => {
  const plain = await post("/api/comments", { docId: "contract", body: "@agent hi" }, "text/plain");
  assert.equal(plain.status, 415);
  assert.equal(plain.body.error, "Send the body as JSON with Content-Type: application/json.");
  const broken = await post("/api/comments", "{ docId: contract", "application/json");
  assert.equal(broken.status, 400);
  assert.match(broken.body.error, /^The body is not valid JSON\. Send \{ docId, body \}/);
  const rule = await post("/api/rules", { docId: "contract", decision: "sometimes" });
  assert.equal(rule.status, 400);
  assert.match(rule.body.error, /^decision: .+\. Send \{ docId, blockId\?, decision: "auto" \| "propose" \| "deny", note\? \}\.$/);
});

test("a body split inside a multi-byte character arrives intact; one over 1 MB is refused", async () => {
  const body = Buffer.from(JSON.stringify({ docId: "contract", body: "Ændring: æøå — ok" }));
  const cut = body.indexOf(Buffer.from("æ")) + 1; // between the two bytes of "æ"
  const status = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request(`${base}/api/comments`, { method: "POST", headers: { "content-type": "application/json", "content-length": body.length } }, (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (c) => (text += c)).on("end", () => resolve({ status: res.statusCode!, text }));
    });
    req.on("error", reject);
    req.write(body.subarray(0, cut));
    setTimeout(() => req.end(body.subarray(cut)), 20);
  });
  assert.equal(status.status, 200, status.text);
  assert.match(status.text, /Ændring: æøå — ok/);
  const big = await post("/api/comments", { docId: "contract", body: "x".repeat(1_100_000) });
  assert.equal(big.status, 413);
});

test("rules: one per scope, and every change is an event on the document", async () => {
  const events = await eventsFor("doc:contract", async () => {
    const first = (await post("/api/rules", { docId: "contract", blockId: "s12", decision: "auto" })).body;
    const second = (await post("/api/rules", { docId: "contract", blockId: "s12", decision: "deny", note: "Indemnities are locked" })).body;
    assert.equal(second.id, first.id, "a rule for a scope that has one replaces it");
    assert.equal(second.decision, "deny");
    const res = await fetch(`${base}/api/rules/${first.id}`, { method: "DELETE" });
    assert.equal(res.status, 200);
  });
  const rules = events.filter((e) => e.artifact.startsWith("rule:"));
  assert.deepEqual(rules.map((e) => [e.change, e.meta?.target, e.actor.kind]), [
    ["created", "doc:contract", "human"],
    ["updated", "doc:contract", "human"],
    ["deleted", "doc:contract", "human"],
  ]);
  const gone = await fetch(`${base}/api/rules/${rules[0]!.artifact.slice("rule:".length)}`, { method: "DELETE" });
  assert.equal(gone.status, 404);
  assert.match(((await gone.json()) as { error: string }).error, /List rules with GET \/api\/rules\./);
});

test("unknown routes list the routes", async () => {
  const res = await fetch(`${base}/api/nope`);
  assert.equal(res.status, 404);
  assert.match(((await res.json()) as { error: string }).error, /^No route GET \/api\/nope\. Routes: GET \/api\/docs/);
});
