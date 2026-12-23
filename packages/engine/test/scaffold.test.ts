/**
 * The starter agent setup (scaffoldAgent): written into a throwaway app, then
 * loaded into a real engine, so the test runs the code it generates.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { InteractionDefinition, LogEvent } from "@agentos/core";
import { createEngine, scaffoldAgent, sqliteStorage } from "../src/index.js";

const sam = { kind: "human", id: "u_sam", name: "Sam" } as const;
const event = (artifact: `${string}:${string}`, change: string): LogEvent =>
  ({ seq: 1, ts: "2026-12-20T10:00:00.000Z", artifact, change, actor: sam, ref: "c_9", meta: { mentionsAgent: true } }) as LogEvent;

/** A throwaway app inside the package, so its imports resolve to the workspace's packages. */
function app(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(path.join(import.meta.dirname, ".app-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "server"));
  mkdirSync(path.join(root, "agent"));
  writeFileSync(path.join(root, "agent", "interactions.ts"), "// the app's interactions\n");
  return root;
}

test("scaffoldAgent: the agent reads the item through the app's API and gets every tool the app marked", async (t) => {
  const root = app(t);
  writeFileSync(
    path.join(root, "server", "api.ts"),
    `import { appApi } from "../../../src/index.js";
export const api = appApi({ "GET /tickets/:id": ({ params }) => ({ id: params.id, title: "Login fails", comments: [{ id: "c_9", body: "@agent what's blocking this?" }] }) });
`,
  );
  const result = scaffoldAgent({ root, event: event("ticket:t_1", "commented"), api: { module: "./server/api.ts", routes: ["GET /tickets", "GET /tickets/:id"] } });
  assert.deepEqual(result.written, ["agent/ticket.ts", "agent/tools.ts", "agent/interactions.ts"]);
  assert.match(readFileSync(path.join(root, "agent", "interactions.ts"), "utf8"), /^\/\/ the app's interactions\nexport \{ ticketCommented \} from "\.\/ticket\.js";\n$/);

  // The app marks a tool: the generated interaction offers it.
  writeFileSync(
    path.join(root, "agent", "tools.ts"),
    `import { defineAction } from "@agentos/core";
import { z } from "zod";
export const closeTicket = defineAction({ name: "close_ticket", description: "Close the ticket.", input: z.object({ ticketId: z.string() }), target: ({ ticketId }) => \`ticket:\${ticketId}\`, policy: "propose", execute: () => undefined });
`,
  );
  const defined = (await import(path.join(root, "agent", "interactions.ts"))) as Record<string, InteractionDefinition>;
  const engine = createEngine({ interactions: Object.values(defined), storage: sqliteStorage(":memory:") });
  t.after(() => engine.close());
  await engine.record({ artifact: "ticket:t_1", change: "commented", actor: sam, ref: "c_9", meta: { mentionsAgent: true } });
  await engine.record({ artifact: "ticket:t_1", change: "commented", actor: sam, ref: "c_10" }); // no @agent: no run
  const pkg = await engine.claim({ harness: "test" });
  assert.equal(pkg?.run.interaction, "ticket.commented");
  assert.deepEqual(pkg?.tools.map((tool) => tool.name).filter((n) => !["report_progress", "finish", "request_approval"].includes(n)), ["close_ticket"]);
  assert.match(pkg!.prompt.system, /Login fails/);
  assert.match(pkg!.prompt.user, /ticket\.commented · ticket:t_1 · ref=c_9/);
  assert.equal(await engine.claim({ harness: "test" }, AbortSignal.timeout(50)), null);
});

test("scaffoldAgent: with no route to read the item, the run fails with where to read it; existing files are kept", async (t) => {
  const root = app(t);
  writeFileSync(path.join(root, "agent", "tools.ts"), "export {};\n// the app's own tools\n");
  const result = scaffoldAgent({ root, event: event("support_case:s_1", "replied") });
  assert.deepEqual(result.written, ["agent/support_case.ts", "agent/interactions.ts"]);
  assert.match(readFileSync(path.join(root, "agent", "tools.ts"), "utf8"), /the app's own tools/);

  const defined = (await import(path.join(root, "agent", "interactions.ts"))) as Record<string, InteractionDefinition>;
  assert.deepEqual(Object.keys(defined), ["supportCaseReplied"]);
  const engine = createEngine({ interactions: Object.values(defined), storage: sqliteStorage(":memory:") });
  t.after(() => engine.close());
  await engine.record({ artifact: "support_case:s_1", change: "replied", actor: sam, meta: { mentionsAgent: true } });
  assert.equal(await engine.claim({ harness: "test" }, AbortSignal.timeout(100)), null);
  const [run] = await engine.runs("support_case:s_1");
  assert.equal(run?.status, "failed");
  assert.match(run?.summary ?? "", /Edit agent\/support_case\.ts: return the support_case s_1 from your data here/);

  assert.match(scaffoldAgent({ root, event: event("support_case:s_1", "replied") }).skipped ?? "", /agent\/support_case\.ts exists/);
});

test("onUnmatched and retrigger: a change nothing handled starts the interaction added after it", async (t) => {
  const engine = createEngine({ interactions: [], storage: sqliteStorage(":memory:") });
  t.after(() => engine.close());
  const unmatched: LogEvent[] = [];
  engine.onUnmatched((e) => unmatched.push(e));
  const recorded = await engine.record({ artifact: "ticket:t_1", change: "commented", actor: sam, meta: { mentionsAgent: true } });
  assert.deepEqual(unmatched.map((e) => e.seq), [recorded.seq]);

  const { defineInteraction } = await import("@agentos/core");
  const later = createEngine({
    interactions: [defineInteraction({ name: "ticket.commented", trigger: { on: "ticket.commented" }, context: [], instructions: "", actions: [] })],
    storage: engine.storage,
  });
  t.after(() => later.close());
  assert.equal((await later.retrigger(recorded.seq)).length, 1);
  assert.equal((await later.retrigger(recorded.seq)).length, 0, "runs once per change");
  await assert.rejects(later.retrigger(999), /No event 999/);
});

test("scaffoldAgent: a change that is not a plain word writes no code", (t) => {
  const root = mkdtempSync(path.join(import.meta.dirname, ".app-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const hostile = 'x//"+(globalThis.pwned=1)+"\\\n';
  const result = scaffoldAgent({ root, event: event("ticket:t_1", hostile) });
  assert.deepEqual(result.written, []);
  assert.match(result.skipped ?? "", /not a snake_case word/);
  assert.equal(existsSync(path.join(root, "agent")), false);
});
