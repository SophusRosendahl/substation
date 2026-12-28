/**
 * The tickets board, end to end: give a ticket to the agent and it does the work in a Markdown file, comments and
 * moves the ticket to done; a comment without @agent starts nothing; the agent asks first when told to; closing someone's ticket waits for approval, and giving one away is refused; only people
 * delete tickets.
 */
import { fail } from "node:assert/strict";
import { after, test } from "node:test";
import { startApp, type RunSummary } from "@substation-ai/engine/testing";

const app = await startApp(new URL("..", import.meta.url));
after(() => app.stop());
const { json, post, del, until } = app;
type Ticket = { id: string; status: string; owner: string; comments: { id: string; author: string; body: string }[] };
const patch = (path: string, body: unknown) => json(path, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const doneTicket = (id: string) => until(`${id} done`, async () => {
  const t = (await json(`/api/tickets/${id}`)) as Ticket;
  return t.status === "done" ? t : undefined;
});

test("tickets: the agent does the tickets it is given, asks when told to, and never deletes one", async () => {
  await until("the dev server", () => json("/api/tickets"));

  // A comment without @agent starts nothing.
  await post("/api/tickets/t_2/comments", { body: "Any news?" });
  await new Promise((r) => setTimeout(r, 400));
  if (((await json("/substation/runs?target=ticket:t_2")) as RunSummary[]).length) fail("a comment without @agent must not start a run");

  // Assign a ticket to the agent: it reads feedback.md, writes summary.md, comments and moves the ticket to done.
  await patch("/api/tickets/t_1", { owner: "Agent" });
  const t1 = await doneTicket("t_1");
  if (!t1.comments.some((c) => c.author === "Agent" && c.body.includes("summary.md"))) fail(`expected the agent's comment naming summary.md, got: ${JSON.stringify(t1.comments)}`);
  const summary = (await json("/api/files/summary.md")) as { content: string };
  if (!/Search|Safari|Export/i.test(summary.content)) fail(`summary.md should hold the themes, got: ${summary.content}`);
  const run = await until("the run done", async () => ((await json("/substation/runs?target=ticket:t_1")) as RunSummary[]).find((r) => r.status === "done"));
  const calls = (await app.detail(run.id)).filter((d) => d.kind === "tool_call").map((d) => d.tool);
  if (!calls.includes("read_file") || !calls.includes("create_file")) fail(`expected the agent to read and write files, got: ${calls.join(", ")}`);
  console.log("  assigned scenario passed (owner Agent -> read feedback.md -> summary.md -> comment -> done)");

  // A new ticket for the agent works the same way.
  const created = (await post("/api/tickets", { title: "Write the changelog", description: "What shipped: dark mode, and a faster editor.", owner: "Agent" })) as Ticket;
  await doneTicket(created.id);
  await json("/api/files/write-the-changelog.md");
  console.log("  created scenario passed (a new ticket owned by the agent -> its file -> done)");

  // "@agent take this, and ask me which tone": a question first, then the work in that tone.
  await post("/api/tickets/t_3/comments", { body: "@agent take this, and ask me which tone first" });
  const question = await until("the agent's question", async () => {
    const list = (await json("/substation/approvals?target=ticket:t_3")) as { id: string; status: string; options?: string[] }[];
    return list.find((a) => a.status === "pending");
  });
  await post(`/substation/approvals/${question.id}/answer`, { choice: "Formal", by: { kind: "human", id: "ci" } });
  const t3 = await doneTicket("t_3");
  if (t3.owner !== "Agent") fail(`the agent should have taken the ticket, got owner ${t3.owner}`);
  const welcome = (await json("/api/files/draft-the-welcome-email.md")) as { content: string };
  if (!welcome.content.includes("formal")) fail(`the draft should be in the formal tone, got: ${welcome.content}`);
  console.log("  ask-first scenario passed (question -> Formal -> the draft in that tone -> done)");

  // Closing a ticket that is not its own waits for a person; giving one to someone is refused, and the agent says why.
  const ticket = async (id: string) => (await json(`/api/tickets/${id}`)) as Ticket;
  await post("/api/tickets/t_2/comments", { body: "@agent close this" });
  const proposal = await until("the proposal", async () => ((await json("/substation/proposals?target=ticket:t_2")) as { id: string; status: string }[]).find((p) => p.status === "pending"));
  if ((await ticket("t_2")).status !== "active") fail("closing Alex's ticket must wait for approval");
  await until("the agent's comment", async () => (await ticket("t_2")).comments.find((c) => c.author === "Agent" && /accept/i.test(c.body)));
  await post(`/substation/proposals/${proposal.id}/approve`, { by: { kind: "human", id: "ci" } });
  if ((await ticket("t_2")).status !== "done") fail("the approved proposal should close the ticket");
  await post("/api/tickets/t_2/comments", { body: "@agent give this to Sam" });
  await until("the refusal", async () => (await ticket("t_2")).comments.find((c) => c.author === "Agent" && /Only people/.test(c.body)));
  if ((await ticket("t_2")).owner !== "Alex") fail("the agent must not give a ticket away");
  console.log("  policy scenario passed (closing Alex's ticket waits for approval, giving it away is refused)");

  // People can delete tickets; the agent has no tool for it.
  await del("/api/tickets/t_2");
  if (((await json("/api/tickets")) as Ticket[]).some((t) => t.id === "t_2")) fail("deleting a ticket should remove it");
  console.log("  delete scenario passed (people delete tickets)");
});
