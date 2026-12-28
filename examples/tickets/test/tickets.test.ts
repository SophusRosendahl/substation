/**
 * The tickets board's agent side on a real engine: a ticket given to the agent, or a comment that tags @agent, starts
 * a run with the ticket and the agent's files as context. The agent moves its own tickets, asks before it moves others, and writes Markdown
 * files in one folder.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createEngine, sqliteStorage } from "@substation-ai/engine";

// The app keeps its data in a folder: a throwaway one here, set before its modules load.
const data = (process.env.SUBSTATION_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "substation-tickets-")));
const interactions = await import("../agent/interactions.js");
const { changeTicket, getTicket } = await import("../server/tickets.js");
const { readFile } = await import("../server/workspace.js");

const sam = { kind: "human", id: "u_sam", name: "Sam" } as const;
const engine = createEngine({ interactions: Object.values(interactions), storage: sqliteStorage(":memory:") });
after(() => (engine.close(), rmSync(data, { recursive: true, force: true })));

test("a ticket given to the agent: it writes a file and moves its own ticket to done", async () => {
  // A comment that does not tag the agent, or a ticket given to a person, starts nothing.
  await engine.record({ artifact: "ticket:t_1", change: "commented", actor: sam });
  await engine.record({ artifact: "ticket:t_1", change: "assigned", actor: sam, meta: { owner: "Alex" } });
  assert.equal(await engine.claim({ harness: "test" }, AbortSignal.timeout(50)), null);

  changeTicket("t_1", { owner: "Agent" });
  await engine.record({ artifact: "ticket:t_1", change: "assigned", actor: sam, meta: { owner: "Agent" } });
  const pkg = await engine.claim({ harness: "test" });
  assert.ok(pkg);
  const context = pkg.context as { ticket: { id: string }; files: { name: string }[] };
  assert.equal(context.ticket.id, "t_1");
  assert.deepEqual(context.files.map((f) => f.name), ["feedback.md"]);

  const call = (tool: string, input: unknown, key: string) => engine.callTool(pkg.run.id, tool, { input, idempotencyKey: key });
  assert.match((await call("create_file", { name: "notes/summary.md", content: "x" }, "a")).status, /error/);
  assert.equal((await call("create_file", { name: "summary.md", content: "# Themes" }, "b")).status, "executed");
  assert.equal(readFile("summary.md").content, "# Themes");
  assert.deepEqual(getTicket("t_1").files, ["summary.md"]);
  assert.throws(() => readFile("../tickets.json"), /No file/);
  assert.equal((await call("update_ticket", { ticketId: "t_1", status: "done" }, "c")).status, "executed");
  assert.equal(getTicket("t_1").status, "done");
  // Not its ticket: a person decides. Giving a ticket to someone else: refused.
  assert.equal((await call("update_ticket", { ticketId: "t_2", status: "done" }, "d")).status, "proposed");
  assert.equal((await call("update_ticket", { ticketId: "t_1", owner: "Sam" }, "e")).status, "denied");
  // The agent's own changes never wake it again.
  assert.equal(await engine.claim({ harness: "test" }, AbortSignal.timeout(50)), null);
});
