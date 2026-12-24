/** The tickets example, end to end: a comment that tags @agent makes the agent take the ticket, comment and hand it back. */
import { fail } from "node:assert/strict";
import { after, test } from "node:test";
import { startApp, type RunSummary } from "@substation-ai/engine/testing";

const app = await startApp(new URL("../examples/tickets", import.meta.url));
after(() => app.stop());
const { json, post, until } = app;

test("tickets: @agent on a ticket takes it, comments and hands it back", async () => {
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
  const run = await until("the run done", async () => ((await json("/substation/runs?target=ticket:t_1")) as RunSummary[]).find((r) => r.status === "done"));
  const calls = (await app.detail(run.id)).filter((d) => d.kind === "tool_call").map((d) => `${d.tool}:${d.result?.status}`);
  if (calls.filter((c) => c === "update_ticket:executed").length !== 2) fail(`expected the agent to take the ticket and hand it back, got: ${calls.join(", ")}`);
  // A comment that does not tag the agent starts nothing.
  const plain = (await post("/api/tickets/t_2/comments", { body: "Any news?" })) as { id: string };
  await post("/substation/events", { artifact: "ticket:t_2", change: "commented", actor: { kind: "human", id: "u_sam", name: "Sam" }, ref: plain.id });
  if (((await json("/substation/runs?target=ticket:t_2")) as RunSummary[]).length) fail("a comment without @agent must not start a run");
  console.log("  tickets passed (@agent on a ticket -> in progress -> comment -> in review, back to Sam)");
});
