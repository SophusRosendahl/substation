/** The quotes example, end to end: Mia's birthday from Jonas's message to the PDF, and a request that says almost nothing. */
import { fail } from "node:assert/strict";
import { after, test } from "node:test";
import { startApp } from "@substation-ai/engine/testing";

const app = await startApp(new URL("..", import.meta.url));
after(() => app.stop());
const { json, post, until } = app;

type Step = { name: string; status: string; fields: Record<string, { value: string | null }>; data?: any; signOffs: string[]; blocked?: string };
type Quote = { id: string; title: string; steps: Step[]; comments: { step: string; authorId: string; body: string }[] };

/** Starts a quote; `inReview` waits for a step to be back in review with more than `after` comments by the agent on it. */
async function start(request: string) {
  const { id } = (await post("/api/quotes", { request })) as { id: string };
  const quote = () => json(`/api/quotes/${id}`) as Promise<Quote>;
  const inReview = (name: string, after = 0) =>
    until(`the ${name} step in review`, async () => {
      const q = await quote();
      const step = q.steps.find((s) => s.name === name)!;
      const said = q.comments.filter((c) => c.step === name && c.authorId === "agent");
      if (step.status !== "review" || said.length <= after) return undefined;
      const last = said.at(-1)!.body;
      if (last.length > 160) fail(`the agent's replies stay under 160 characters: ${last}`);
      return { q, step, last };
    });
  const comment = (step: string, body: string) => post(`/api/steps/${id}-${step}/comments`, { body });
  const approve = (step: string) => fetch(`${app.url}/api/steps/${id}-${step}/approve`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  return { id, quote, inReview, comment, approve };
}
const example = "Hi, I'm Jonas Berg (jonas.berg@example.com). Mia turns 8 on 12 June and wants a taco truck, and churros. We'll be 25 kids and 10 grown-ups. Can you do us a good price?";

test("quotes: the party, the menu and the quote, each signed off", async () => {
  const { id, quote, inReview, comment, approve } = await start(example);

  let { q, step, last } = await inReview("party");
  const { fields } = step;
  if (q.title !== "Mia's 8th birthday" || !/^\d{4}-06-12$/.test(fields.date?.value ?? "") || fields.guests?.value !== "25 kids and 10 grown-ups") fail(`party fields: ${JSON.stringify(fields)}`);
  if (fields.place?.value !== null || fields.allergies?.value !== null || !/Where is it, and does anyone have allergies\?/.test(last)) fail(`the place and allergies are missing, so the agent asks: ${last}`);
  if ((await approve("party")).status !== 409) fail("a party without a place cannot be approved");
  await comment("party", "It's in our garden, Elm Road 4, and Mia's cousin can't have nuts");
  ({ step } = await inReview("party", 1));
  if (step.fields.place?.value !== "Garden, Elm Road 4" || step.fields.allergies?.value !== "nuts (Mia's cousin)" || step.fields.customer?.value !== "Jonas Berg") fail(`the comment fills the place and the allergy only: ${JSON.stringify(step.fields)}`);
  console.log("  the party passed (message -> fields; place and allergies asked for, not guessed)");

  await approve("party");
  ({ step } = await inReview("menu"));
  const skus = () => step.data.lines.map((l: { sku: string }) => l.sku).join();
  if (skus() !== "TRK-TACO,TACO,CHURRO-CHOC,LEMON" || step.data.net !== 1035) fail(`expected tacos and churros without nuts, 10% off the truck: ${JSON.stringify(step)}`);
  await comment("menu", "Use the peanut caramel churros");
  ({ step, last } = await inReview("menu", 1));
  if (skus() !== "TRK-TACO,TACO,CHURRO-CHOC,LEMON" || !/has nuts in it/.test(last)) fail(`the engine keeps nuts off the menu, and the agent says so: ${last}`);
  await comment("menu", "Make the truck discount 20%");
  ({ step, last } = await inReview("menu", 2));
  if (step.data.net !== 990 || !/20% off/.test(last)) fail(`expected 20% off the truck: ${last} ${JSON.stringify(step)}`);
  await approve("menu");
  console.log("  the menu passed (nuts refused by the engine; 20% off the truck when asked)");

  await inReview("quote");
  const pdf = await fetch(`${app.url}/api/quotes/${id}/pdf/1`);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  if (pdf.headers.get("content-type") !== "application/pdf" || bytes.subarray(0, 5).toString() !== "%PDF-") fail(`expected the quote PDF, got ${pdf.status} ${pdf.headers.get("content-type")}`);
  await approve("quote");
  if ((await quote()).steps.some((s) => s.status !== "approved")) fail("every step should be approved");
  console.log("  the quote passed (make_pdf -> PDF v1 -> approved)");
});

test("quotes: a request that says almost nothing: the agent guesses nothing and asks for what it needs", async () => {
  const { inReview, comment } = await start("birthday, help!");
  let { step, last } = await inReview("party");
  const filled = Object.entries(step.fields).filter(([, f]) => f.value !== null).map(([name]) => name);
  if (filled.join() !== "occasion" || !/What day is it, how many guests are coming, and where is it\?/.test(last)) fail(`expected one question for the date, guests and place: ${last} ${filled}`);
  if (!/the date, the number of guests, the place/.test(step.blocked ?? "")) fail(`the page says what is missing: ${step.blocked}`);
  await comment("party", "12 June, 20 kids");
  ({ step, last } = await inReview("party", 1));
  if (!/the place\./.test(step.blocked ?? "") || !/where is it/i.test(last)) fail(`the place is still missing: ${last} ${step.blocked}`);
  await comment("party", "Kødbyen");
  ({ step, last } = await inReview("party", 2));
  if (step.blocked || step.fields.place?.value !== "Kødbyen" || !/allergies\?/.test(last)) fail(`an answer without a tag reaches the agent, which still asks about allergies: ${last} ${JSON.stringify(step.fields)}`);
  console.log("  the vague request passed (nothing guessed; plain answers, without @agent, fill the gaps)");
});

test("quotes: one answer with everything in it, and a request that is not an answer", async () => {
  const { inReview, comment } = await start("birthday, help!");
  await inReview("party");
  await comment("party", "Make the truck discount 60%");
  let { step } = await inReview("party", 1);
  if (step.fields.place?.value) fail(`a request is not a place: ${JSON.stringify(step.fields.place)}`);
  await comment("party", "January 19. I'm Jonas Berg. 20 guests. Kødbyen. No allergies");
  ({ step } = await inReview("party", 2));
  if (step.blocked || step.fields.place?.value !== "Kødbyen" || step.fields.allergies?.value !== "none") fail(`expected every answer in its field: ${JSON.stringify(step)}`);
  console.log("  the full answer passed (every part in its field; a request is not taken for a place)");
});
