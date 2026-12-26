/**
 * The tickets board's agent side on a real engine: a ticket given to the agent, or a comment that tags @agent, starts
 * a run with the ticket and the agent's files as context. The agent moves only its own tickets, and writes Markdown
 * files in one folder.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createEngine, sqliteStorage } from "@substation-ai/engine";
import * as interactions from "../agent/interactions.js";
import { changeTicket, getTicket } from "../server/tickets.js";
import { readFile } from "../server/workspace.js";

const sam = { kind: "human", id: "u_sam", name: "Sam" } as const;
const engine = createEngine({ interactions: Object.values(interactions), storage: sqliteStorage(":memory:") });
after(() => engine.close());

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
  assert.equal((await call("update_ticket", { ticketId: "t_1", status: "done" }, "c")).status, "executed");
  assert.equal(getTicket("t_1").status, "done");
  // Not its ticket: refused. Giving a ticket to someone else: refused.
  assert.equal((await call("update_ticket", { ticketId: "t_2", status: "done" }, "d")).status, "denied");
  assert.equal((await call("update_ticket", { ticketId: "t_1", owner: "Sam" }, "e")).status, "denied");
  // The agent's own changes never wake it again.
  assert.equal(await engine.claim({ harness: "test" }, AbortSignal.timeout(50)), null);
});
