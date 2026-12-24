/** The quotes example, end to end: one quote from the example email through intake, offer and PDF, with sign-offs by Sam and Lena. */
import { fail } from "node:assert/strict";
import { after, test } from "node:test";
import { startApp } from "@substation-ai/engine/testing";

const app = await startApp(new URL("../examples/quotes", import.meta.url));
after(() => app.stop());
const { json, post, until } = app;

test("quotes: intake, offer and PDF, each signed off", async () => {
  type Step = { name: string; status: string; fields: Record<string, { value: string | null }>; data?: any; signOffs: string[]; pending: string[] };
  type Quote = { id: string; steps: Step[]; comments: { step: string; authorId: string; body: string }[] };
  const example = (await until("the dev server", () => json("/api/example"))) as { title: string; request: string };
  const { id } = (await post("/api/quotes", example)) as { id: string };
  const quote = () => json(`/api/quotes/${id}`) as Promise<Quote>;
  /** Waits for a step to be in review again after `after` comments by the agent on it. */
  const inReview = (name: string, after: number) =>
    until(`the ${name} step in review`, async () => {
      const q = await quote();
      const step = q.steps.find((s) => s.name === name)!;
      return step.status === "review" && q.comments.filter((c) => c.step === name && c.authorId === "agent").length > after ? { q, step } : undefined;
    });

  let { q, step } = await inReview("intake", 0);
  if (step.fields.company?.value !== "Nordlys Design AS" || step.fields.deliveryAddress?.value !== null) fail(`intake fields: ${JSON.stringify(step.fields)}`);
  if (!/delivery address is missing/.test(q.comments.at(-1)!.body)) fail(`the agent's summary should name the missing address: ${q.comments.at(-1)!.body}`);
  await post(`/api/steps/${id}-intake/comments`, { body: "@agent the delivery address is Storgata 12, 0155 Oslo" });
  ({ step } = await inReview("intake", 1));
  if (step.fields.deliveryAddress?.value !== "Storgata 12, 0155 Oslo" || step.fields.company?.value !== "Nordlys Design AS") fail(`the comment should fill the address only: ${JSON.stringify(step.fields)}`);
  console.log("  quote intake passed (email -> fields, address missing -> @agent comment fills it)");

  await post(`/api/steps/${id}-intake/approve`, {});
  ({ step } = await inReview("offer", 0));
  if (step.data?.net !== 40_639.2 || [...step.pending].sort().join() !== "u_lena,u_sam") fail(`expected an 18% desk discount signed off by Sam and Lena, got: ${JSON.stringify(step)}`);
  await post(`/api/steps/${id}-offer/approve`, {});
  if ((await quote()).steps[1]!.status !== "review") fail("one of two sign-offs must not approve the offer");
  await post(`/api/steps/${id}-offer/comments`, { body: "@agent make the desk discount 15%" });
  ({ step } = await inReview("offer", 1));
  if (step.data?.net !== 41_496 || step.pending.join() !== "u_sam" || step.signOffs.length) fail(`expected 15% and only Sam to sign off again, got: ${JSON.stringify(step)}`);
  const refused = await fetch(`${app.url}/api/steps/${id}-offer/approve`, { method: "POST", headers: { "content-type": "application/json", "x-user": "u_lena" }, body: "{}" });
  if (refused.status !== 403) fail(`Lena's sign-off is not needed at 15%, so it should be refused; got ${refused.status}`);
  await post(`/api/steps/${id}-offer/approve`, {});
  console.log("  quote offer passed (18% -> Sam and Lena sign off; @agent 15% -> only Sam)");

  ({ step } = await inReview("pdf", 0));
  const pdf = await fetch(`${app.url}/api/quotes/${id}/pdf/1`);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  if (pdf.headers.get("content-type") !== "application/pdf" || bytes.subarray(0, 5).toString() !== "%PDF-") fail(`expected the quote PDF, got ${pdf.status} ${pdf.headers.get("content-type")}`);
  await post(`/api/steps/${id}-pdf/approve`, {});
  if ((await quote()).steps.some((s) => s.status !== "approved")) fail("every step should be approved");
  console.log("  quote PDF passed (make_pdf -> PDF v1 -> approved: quote done)");
});
