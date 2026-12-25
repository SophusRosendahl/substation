/**
 * The shifts example, end to end, all from the chat: a day off is covered (applied at once), a swap waits for the
 * manager (a proposal she accepts), a shift for someone over their hours is refused, and a loosely worded request
 * ("Maria is out cover her shift", no day) still works.
 */
import { fail } from "node:assert/strict";
import { after, test } from "node:test";
import { startApp, type RunSummary } from "@substation-ai/engine/testing";

const app = await startApp(new URL("../examples/shifts", import.meta.url));
after(() => app.stop());
const { json, post, until } = app;

test("shifts: a change applied, one proposed, one refused, all from the chat", async () => {
  type Shift = { id: string; person: string | null };
  type Week = { shifts: Shift[]; people: { name: string; hours: number; off: string[] }[]; chat: { author: string; body: string }[] };
  const sam = { kind: "human", id: "u_sam", name: "Sam" };
  const week = () => json("/api/schedule") as Promise<Week>;
  const shift = async (id: string) => (await week()).shifts.find((s) => s.id === id)!;
  const replies = async () => (await week()).chat.filter((m) => m.author === "Agent");
  // What the page does: save through the app's API, then record the change in the event log (useAgentic).
  const say = async (body: string) => {
    const before = (await replies()).length;
    const saved = (await post("/api/chat", { body })) as { id: string };
    await post("/substation/events", { artifact: "schedule:week", change: "messaged", actor: sam, ref: saved.id });
    return until(`the agent's reply to "${body}"`, async () => (await replies())[before]);
  };
  const short = (body: string) => {
    if (body.length > 160) fail(`replies should be short, got ${body.length} characters: ${body}`);
  };
  await until("the dev server", week);

  const covered = await say("Maria is out Thursday, cover her shift");
  short(covered.body);
  if (!(await week()).people.find((p) => p.name === "Maria")?.off.includes("thu")) fail("expected Maria off on Thursday");
  if ((await shift("thu_morning_counter")).person !== "Jonas") fail(`expected Jonas on Thursday morning, got: ${covered.body}`);
  const run = await until("the chat's run done", async () => ((await json("/substation/runs?target=schedule:week")) as RunSummary[]).find((r) => r.status === "done"));
  const calls = (await app.detail(run.id)).filter((d) => d.kind === "tool_call").map((d) => `${d.tool}:${d.result?.status}`);
  for (const expected of ["set_time_off:executed", "find_available:executed", "assign_shift:executed", "reply_in_chat:executed"]) {
    if (!calls.includes(expected)) fail(`expected ${expected} in the run, got: ${calls.join(", ")}`);
  }
  console.log(`  shifts cover passed (Maria is out Thursday -> Jonas takes the shift: "${covered.body}")`);

  // Taking a shift from someone who can work it waits for the manager.
  const swap = await say("Find someone to swap Jonas's Tuesday evening");
  short(swap.body);
  const proposal = await until("a proposal for the swap", async () => ((await json("/substation/proposals?target=schedule:week")) as { id: string; status: string; input: { person?: string } }[]).find((p) => p.status === "pending"));
  if ((await shift("tue_evening_counter")).person !== "Jonas") fail("the shift must stay with Jonas until the manager accepts");
  await post(`/substation/proposals/${proposal.id}/approve`, { by: sam });
  if ((await shift("tue_evening_counter")).person !== proposal.input.person) fail("accepting the proposal should move the shift");
  console.log(`  shifts swap passed (proposal -> accepted -> ${proposal.input.person}: "${swap.body}")`);

  // Nobody goes over their hours: refused, with the reason.
  const refused = await say("Give Saturday evening to Lena");
  short(refused.body);
  if (!/over their 32/.test(refused.body)) fail(`expected the hours rule as the reason, got: ${refused.body}`);
  if ((await shift("sat_evening_counter")).person !== null) fail("the refused shift must stay open");
  console.log(`  shifts refusal passed ("${refused.body}")`);

  // Loosely worded, with no day: still understood (today, or her next shift from today).
  const loose = await say("Maria is out cover her shift");
  short(loose.body);
  if ((await week()).people.find((p) => p.name === "Maria")!.off.length < 2 || !/Maria is off/.test(loose.body)) fail(`expected another day off for Maria, got: ${loose.body}`);
  console.log(`  shifts loose wording passed ("${loose.body}")`);

  // Anything else gets a short answer, not a wall of text.
  short((await say("what's the weather")).body);
});
