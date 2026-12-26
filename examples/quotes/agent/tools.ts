/**
 * The quote workflow: the workflowSteps kit on the app's quotes, with three
 * steps (the party, truck and menu, the quote), and the two tools only this
 * app has. Two rules here hold whichever model plays the agent: nothing a
 * guest is allergic to gets on the menu, and no discount goes over the maximum.
 */
import { defineTool } from "@substation-ai/engine";
import { flowOf, nameOf, workflowSteps, type Flow, type FlowStep } from "@substation-ai/kits";
import { z } from "zod";
import { flows } from "../server/db.js";
import { ALLERGENS, menu, people, pricing, type Allergen } from "../server/seed.js";

export interface MenuLine { sku: string; name: string; emoji: string; qty: number; price: number; discount: number; net: number; why?: string }
export interface MenuOffer { lines: MenuLine[]; list: number; net: number }
export interface PdfVersion { n: number; at: string; paymentTerms: string; validDays: number; note: string; email: { to: string; subject: string; body: string } }

/** Without these there is nothing to quote, so the party cannot be approved. */
const ESSENTIALS: Record<string, string> = { date: "the date", guests: "the number of guests", place: "the place" };

/** Why a person cannot sign the step off yet, or undefined when they can. */
export function blocked(step: FlowStep): string | undefined {
  if (step.name !== "party" || step.status !== "review") return undefined;
  const missing = Object.keys(ESSENTIALS).filter((f) => !step.fields[f]?.value).map((f) => ESSENTIALS[f]!);
  return missing.length ? `Still missing: ${missing.join(", ")}. Tell the agent in a comment, e.g. "@agent it's on 12 June, for 20 guests, at Elm Road 4".` : undefined;
}

/** Lines over the sign-off threshold. */
const bigDiscounts = (offer: MenuOffer | undefined) => offer?.lines.filter((l) => l.discount > pricing.signOffOver) ?? [];

export const quotes = workflowSteps(flows, {
  steps: [
    {
      name: "party",
      title: "The party",
      fields: {
        occasion: 'What they celebrate, in a few words, e.g. "Mia\'s 8th birthday".',
        customer: "The name of the person asking.",
        email: "Their email address.",
        date: "The day of the party, as YYYY-MM-DD: the next such day after today.",
        guests: 'How many guests, in their words, e.g. "25 kids and 10 grown-ups".',
        place: "Where the truck should park: the address, or how they describe the place.",
        food: "What they want to eat and drink.",
        allergies: `What guests cannot eat, using the words ${ALLERGENS.join(", ")} where they fit, e.g. "nuts (Mia's cousin)". "none" only when they say there are none. Never guess: null when they do not say.`,
      },
    },
    { name: "menu", title: "Truck and menu", ready: (s) => (s.data ? undefined : "Set the truck and menu with set_menu first.") },
    { name: "quote", title: "The quote", ready: (s) => ((s.data as { versions?: unknown[] } | undefined)?.versions?.length ? undefined : "Make the PDF with make_pdf first.") },
  ],
  people,
  // The quote's owner signs every step off; a big discount needs Lena too.
  signOff: (step: FlowStep, flow: Flow) => [flow.ownerId, ...(step.name === "menu" && bigDiscounts(step.data as MenuOffer).length ? [pricing.approver] : [])],
});

/** What the guests of a step's party cannot eat, from the approved first step. */
function allergensOf(stepId: string): { allergens: Allergen[]; said: string } {
  const said = flows.get(flowOf({ stepId }).slice("flow:".length))?.steps[0]?.fields.allergies?.value ?? "";
  return { said, allergens: ALLERGENS.filter((a) => said.toLowerCase().includes(a === "nuts" ? "nut" : a)) };
}

export const setMenu = defineTool({
  name: "set_menu",
  description: `Set the truck and the menu, with quantity and discount per line. Send every line each time: this replaces the menu. A discount over ${pricing.signOffOver}% needs ${nameOf(people, pricing.approver)}'s sign-off too. Refused: anything a guest is allergic to, and discounts over ${pricing.maxDiscount}%.`,
  input: z.object({
    stepId: z.string().describe("step.stepId from the context."),
    lines: z
      .array(
        z.object({
          sku: z.string().describe("A sku from menu in the context."),
          qty: z.number().int().positive().describe("1 for a truck; one portion per guest for food and drinks."),
          discount: z.number().min(0).max(100).describe("Percent off, e.g. 10. 0 for none."),
          why: z.string().optional().describe("Why this item or discount, in a few words."),
        }),
      )
      .min(1),
  }),
  target: ({ stepId }) => `step:${stepId}`,
  within: flowOf,
  label: ({ lines }) => `Menu: ${lines.length} line${lines.length === 1 ? "" : "s"}`,
  policy: ({ stepId, lines }) => {
    const { allergens, said } = allergensOf(stepId);
    const unsafe = lines.flatMap((l) => {
      const item = menu.find((m) => m.sku === l.sku);
      const has = item?.contains.filter((c) => allergens.includes(c)) ?? [];
      return has.length ? [`${item!.name} contains ${has.join(" and ")}`] : [];
    });
    if (unsafe.length) return { decision: "deny", reason: `${unsafe.join("; ")}, and the party has an allergy: ${said}. Pick something else.` };
    const over = lines.filter((l) => l.discount > pricing.maxDiscount);
    if (over.length) return { decision: "deny", reason: `Discounts stop at ${pricing.maxDiscount}% (${over.map((l) => `${l.sku} at ${l.discount}%`).join(", ")}). Lower them, and say in your summary what was asked for.` };
    return { decision: "auto", reason: "saved: people sign the menu off once you submit the step" };
  },
  check: ({ stepId, lines }, { run }) => {
    quotes.own(stepId, run);
    for (const l of lines) {
      const item = menu.find((m) => m.sku === l.sku);
      if (!item) throw new Error(`Nothing called "${l.sku}" on the menu. Use a sku from menu: ${menu.map((m) => m.sku).join(", ")}.`);
      if (item.per === "party" && l.qty !== 1) throw new Error(`${item.name} is hired once per party: set its qty to 1.`);
    }
  },
  execute: ({ stepId, lines }, { run }) => {
    const priced = lines.map((l) => {
      const { name, emoji, price } = menu.find((m) => m.sku === l.sku)!;
      return { ...l, name, emoji, price, net: Math.round(price * l.qty * (100 - l.discount)) / 100 };
    });
    const offer: MenuOffer = { lines: priced, list: priced.reduce((t, l) => t + l.price * l.qty, 0), net: priced.reduce((t, l) => t + l.net, 0) };
    quotes.saveData(stepId, run, offer);
    const over = bigDiscounts(offer);
    return { net: offer.net, list: offer.list, ...(over.length ? { note: `${over.map((l) => l.sku).join(", ")} over ${pricing.signOffOver}%: ${nameOf(people, pricing.approver)} signs off too.` } : {}) };
  },
});

export const makePdf = defineTool({
  name: "make_pdf",
  description:
    "Make a new version of the quote PDF from the approved party and menu, with the terms you set, and draft the email that sends it to the customer. Nothing is sent: people send it once they sign the step off. Each call adds a version; people see the newest.",
  input: z.object({
    stepId: z.string().describe("step.stepId from the context."),
    paymentTerms: z.string().describe('When they pay, completing "Pay …": terms.paymentTerms unless the customer or a comment asks for other terms.'),
    validDays: z.number().int().positive().describe("How many days the quote is valid: terms.validDays unless asked otherwise."),
    note: z.string().describe("One or two cheerful sentences for the customer. Name any allergy the menu avoids, or ask about allergies if none were mentioned."),
    email: z.object({ subject: z.string().min(1), body: z.string().min(1).describe("A short, friendly email to the customer, in their language, saying the quote is attached.") }),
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
    return { version: version.n, email: `drafted to ${to || "the customer (no email address yet)"}, not sent` };
  },
});
