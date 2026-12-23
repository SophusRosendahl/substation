/**
 * The tickets demo's agent side on a real engine: a comment that tags @agent
 * starts a run with the ticket as context; the agent may move and comment on
 * the ticket, and closing one waits for a person's approval.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createEngine, sqliteStorage } from "@substation/engine";
import * as interactions from "../agent/interactions.js";
import { addComment, getTicket } from "../server/tickets.js";

const sam = { kind: "human", id: "u_sam", name: "Sam" } as const;
const engine = createEngine({ interactions: Object.values(interactions), storage: sqliteStorage(":memory:") });
after(() => engine.close());

test("@agent on a ticket: the agent works on it, and closing it waits for a person", async () => {
  // A comment that does not tag the agent starts nothing.
  await engine.record({ artifact: "ticket:t_1", change: "commented", actor: sam });
  assert.equal(await engine.claim({ harness: "test" }, AbortSignal.timeout(50)), null);

  const comment = addComment("t_1", "Sam", "@agent take this one");
  await engine.record({ artifact: "ticket:t_1", change: "commented", actor: sam, ref: comment.id, meta: { mentionsAgent: true } });
  const pkg = await engine.claim({ harness: "test" });
  assert.ok(pkg);
  assert.equal((pkg.context as { ticket: { id: string } }).ticket.id, "t_1");
  assert.deepEqual(pkg.tools.map((t) => t.name).slice(0, 2), ["update_ticket", "comment_on_ticket"]);

  const call = (tool: string, input: unknown, key: string) => engine.callTool(pkg.run.id, tool, { input, idempotencyKey: key });
  assert.equal((await call("update_ticket", { ticketId: "t_1", status: "in_progress", assignee: "Agent" }, "a")).status, "executed");
  assert.equal(getTicket("t_1").status, "in_progress");

  // Closing waits for a person: a proposal, and nothing changes until someone accepts it.
  const closing = await call("update_ticket", { ticketId: "t_1", status: "done" }, "b");
  assert.equal(closing.status, "proposed");
  assert.equal(getTicket("t_1").status, "in_progress");
  const [proposal] = await engine.proposals("ticket:t_1");
  assert.equal(proposal?.status, "pending");
  await engine.approve(proposal!.id, sam);
  assert.equal(getTicket("t_1").status, "done");

  assert.equal((await call("comment_on_ticket", { ticketId: "t_1", body: "Done; please review." }, "c")).status, "executed");
  assert.equal(getTicket("t_1").comments.at(-1)?.author, "Agent");
  // The agent's own changes never wake it again.
  assert.equal(await engine.claim({ harness: "test" }, AbortSignal.timeout(50)), null);
});
