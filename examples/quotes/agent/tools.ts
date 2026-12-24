/**
 * The quote workflow: the workflowSteps kit on the app's quotes, with three
 * steps (intake, offer, PDF), and the two tools only this app has.
 */
import { defineTool } from "@substation-ai/engine";
import { flowOf, nameOf, workflowSteps, type Flow, type FlowStep } from "@substation-ai/kits";
import { z } from "zod";
import { flows } from "../server/db.js";
import { catalogue, people, pricing } from "../server/seed.js";

export interface OfferLine { sku: string; name: string; qty: number; price: number; discount: number; net: number; why?: string }
export interface Offer { lines: OfferLine[]; list: number; net: number }
export interface PdfVersion { n: number; at: string; paymentTerms: string; validDays: number; note: string; email: { to: string; subject: string; body: string } }

/** Lines over the sign-off threshold. */
const bigDiscounts = (offer: Offer | undefined) => offer?.lines.filter((l) => l.discount > pricing.signOffOver) ?? [];

export const quotes = workflowSteps(flows, {
  steps: [
    {
      name: "intake",
      title: "Intake",
      fields: {
        company: "The customer's company name.",
        contact: "The person asking, with their role if given.",
        email: "The contact's email address.",
        phone: "The contact's phone number.",
        deliveryAddress: "Where to deliver.",
        neededBy: "When they need the delivery, as YYYY-MM-DD.",
        items: "What they ask for: one line per item, with quantity, in their words.",
      },
    },
    { name: "offer", title: "Products and prices", ready: (s) => (s.data ? undefined : "Set the offer's lines with set_offer_lines first.") },
    { name: "pdf", title: "Quote PDF", ready: (s) => ((s.data as { versions?: unknown[] } | undefined)?.versions?.length ? undefined : "Make the PDF with make_pdf first.") },
  ],
  people,
  // The quote's owner signs every step off; a discount over the threshold needs the sales manager too.
  signOff: (step: FlowStep, flow: Flow) => [flow.ownerId, ...(step.name === "offer" && bigDiscounts(step.data as Offer).length ? [pricing.approver] : [])],
});

export const setOfferLines = defineTool({
  name: "set_offer_lines",
  description: `Set the offer: the catalogue products that answer the customer's request, with quantity and discount per line. Send every line each time: this replaces the offer. A discount over ${pricing.signOffOver}% needs ${nameOf(people, pricing.approver)}'s sign-off too; none may exceed ${pricing.maxDiscount}% (see terms).`,
  input: z.object({
    stepId: z.string().describe("step.stepId from the context."),
    lines: z
      .array(
        z.object({
          sku: z.string().describe("A sku from catalogue in the context."),
          qty: z.number().int().positive(),
          discount: z.number().min(0).max(100).describe("Percent off the list price, e.g. 10."),
          why: z.string().optional().describe("Why this product or discount, in a few words."),
        }),
      )
      .min(1),
  }),
  target: ({ stepId }) => `step:${stepId}`,
  within: flowOf,
  label: ({ lines }) => `Offer: ${lines.length} line${lines.length === 1 ? "" : "s"}`,
  policy: ({ lines }) => {
    const over = lines.filter((l) => l.discount > pricing.maxDiscount);
    return over.length
      ? { decision: "deny", reason: `Discounts are capped at ${pricing.maxDiscount}% (${over.map((l) => `${l.sku} at ${l.discount}%`).join(", ")}). Lower them, and say in your summary what the customer asked for.` }
      : { decision: "auto", reason: "saved: people sign the offer off once you submit the step" };
  },
  check: ({ stepId, lines }, { run }) => {
    quotes.own(stepId, run);
    for (const l of lines) {
      const product = catalogue.find((p) => p.sku === l.sku);
      if (!product) throw new Error(`No product "${l.sku}". Use a sku from catalogue: ${catalogue.map((p) => p.sku).join(", ")}.`);
      if (l.qty > product.stock) throw new Error(`Only ${product.stock} of ${l.sku} in stock. Offer ${product.stock} and say so in your summary.`);
    }
  },
  execute: ({ stepId, lines }, { run }) => {
    const priced = lines.map((l) => {
      const p = catalogue.find((c) => c.sku === l.sku)!;
      return { ...l, name: p.name, price: p.price, net: Math.round(p.price * l.qty * (100 - l.discount)) / 100 };
    });
    const offer: Offer = { lines: priced, list: priced.reduce((t, l) => t + l.price * l.qty, 0), net: priced.reduce((t, l) => t + l.net, 0) };
    quotes.saveData(stepId, run, offer);
    const over = bigDiscounts(offer);
    return { net: offer.net, list: offer.list, ...(over.length ? { note: `${over.map((l) => l.sku).join(", ")} over ${pricing.signOffOver}%: ${nameOf(people, pricing.approver)} signs off too.` } : {}) };
  },
});

export const makePdf = defineTool({
  name: "make_pdf",
  description:
    "Make a new version of the quote PDF from the approved intake and offer, with the terms you set, and draft the email that sends it to the customer. Nothing is sent: people send it once they sign the step off. Each call adds a version; people see the newest.",
  input: z.object({
    stepId: z.string().describe("step.stepId from the context."),
    paymentTerms: z.string().describe("terms.paymentTerms unless the customer or a comment asks for other terms."),
    validDays: z.number().int().positive().describe("How many days the quote is valid: terms.validDays unless asked otherwise."),
    note: z.string().describe("A short note on the quote for the customer, e.g. about delivery."),
    email: z.object({ subject: z.string().min(1), body: z.string().min(1).describe("The email to the contact, in their language, saying the quote is attached.") }),
  }),
  target: ({ stepId }) => `step:${stepId}`,
  within: flowOf,
  label: () => "New PDF version",
  policy: "auto",
  check: ({ stepId }, { run }) => void quotes.own(stepId, run),
  execute: ({ stepId, paymentTerms, validDays, note, email }, { run }) => {
    const { flow, step } = quotes.own(stepId, run);
    const versions = (step.data as { versions?: PdfVersion[] } | undefined)?.versions ?? [];
    const to = flow.steps[0]!.fields.email?.value ?? "";
    const version: PdfVersion = { n: versions.length + 1, at: new Date().toISOString(), paymentTerms, validDays, note, email: { to, ...email } };
    quotes.saveData(stepId, run, { versions: [...versions, version] });
    return { version: version.n, email: `drafted to ${to || "the contact (no email in the intake)"}, not sent` };
  },
});
