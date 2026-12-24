/**
 * The shifts example, end to end: the chat covers a day off (applied at once), a note on a shift asks for a swap
 * (a proposal the manager accepts), and a note asks for someone over their hours (refused, with who could take it).
 */
import { fail } from "node:assert/strict";
import { after, test } from "node:test";
import { startApp, type RunSummary } from "@substation-ai/engine/testing";

const app = await startApp(new URL("../examples/shifts", import.meta.url));
after(() => app.stop());
const { json, post, until } = app;

test("shifts: a change applied, one proposed, one refused", async () => {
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
  const run = await until("the chat's run done", async () => ((await json("/substation/runs?target=schedule:week")) as RunSummary[]).find((r) => r.status === "done"));
  const calls = (await app.detail(run.id)).filter((d) => d.kind === "tool_call").map((d) => `${d.tool}:${d.result?.status}`);
  for (const expected of ["set_time_off:executed", "find_available:executed", "assign_shift:executed", "reply_in_chat:executed"]) {
    if (!calls.includes(expected)) fail(`expected ${expected} in the run, got: ${calls.join(", ")}`);
  }
  console.log("  shifts chat passed (Maria is out Thursday -> time off -> find cover -> Jonas takes the shift -> reply)");

  // Taking a shift from someone who can work it waits for the manager.
  await say("/api/shifts/tue_evening_counter/notes", "noted", "Jonas asked about this one");
  await say("/api/shifts/tue_evening_counter/notes", "noted", "@agent find someone to swap", true);
  const proposal = await until("a proposal for the swap", async () => ((await json("/substation/proposals?target=schedule:week")) as { id: string; status: string; input: { person?: string } }[]).find((p) => p.status === "pending"));
  if ((await shift("tue_evening_counter")).person !== "Jonas") fail("the shift must stay with Jonas until the manager accepts");
  await post(`/substation/proposals/${proposal.id}/approve`, { by: sam });
  if ((await shift("tue_evening_counter")).person !== proposal.input.person) fail("accepting the proposal should move the shift");
  console.log(`  shifts swap passed (@agent find someone to swap -> proposal -> accepted -> ${proposal.input.person} has the shift)`);

  // Nobody goes over their hours: refused, and the agent says who could take it.
  await say("/api/shifts/sat_evening_counter/notes", "noted", "@agent give this one to Lena anyway", true);
  const note = await until("the agent's note on the refusal", async () => (await shift("sat_evening_counter")).notes.find((n) => n.author === "Agent"));
  if (!/over their 32/.test(note.body)) fail(`expected the hours rule as the reason, got: ${note.body}`);
  if ((await shift("sat_evening_counter")).person !== null) fail("the refused shift must stay open");
  if (((await json("/substation/runs?target=schedule:week")) as RunSummary[]).length !== 3) fail("expected three runs: the note without @agent starts none");
  console.log("  shifts refusal passed (@agent give this one to Lena anyway -> refused: over her hours -> says who could)");
});
