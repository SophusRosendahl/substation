/** One interaction per step of a quote. Every export is registered (agent/station.ts). */
import { defineInteraction, defineResolver } from "@substation-ai/engine";
import { nameOf } from "@substation-ai/kits";
import { makePdf, quotes, setOfferLines } from "./tools.js";
import { catalogue, people, pricing } from "../server/seed.js";

/** The rules every step works under: currency, VAT, discounts and who signs them off, the default terms. */
const terms = defineResolver({
  name: "terms",
  resolve: () => ({
    prices: `${pricing.currency}, excluding ${pricing.vat}% VAT. Totals are net of discounts.`,
    discounts: `Up to 10% for a large order or a competing offer; more only when a person asks. Over ${pricing.signOffOver}% needs ${nameOf(people, pricing.approver)} to sign the offer off too. The maximum is ${pricing.maxDiscount}%.`,
    paymentTerms: pricing.paymentTerms,
    validDays: pricing.validDays,
  }),
});
const products = defineResolver({ name: "catalogue", resolve: () => catalogue });

export const intake = defineInteraction({
  name: "quote.intake",
  trigger: quotes.trigger("intake"),
  context: [quotes.step],
  instructions: [quotes.instructions("intake"), "Intake: fill the fields from the customer's request."].join("\n"),
  tools: [quotes.setField, quotes.submitStep],
});

export const offer = defineInteraction({
  name: "quote.offer",
  trigger: quotes.trigger("offer"),
  context: [quotes.step, terms, products],
  instructions: [
    quotes.instructions("offer"),
    "Products and prices: answer each requested item in the intake (earlierSteps) with a catalogue product, with set_offer_lines. List price unless the customer or a comment gives a reason for a discount (terms.discounts); say why on the line. Asked for more than the maximum: offer the maximum, and say in your summary what was asked. Then submit_step, naming the net total and any discount that needs sign-off.",
  ].join("\n"),
  tools: [setOfferLines, quotes.submitStep],
});

export const pdf = defineInteraction({
  name: "quote.pdf",
  trigger: quotes.trigger("pdf"),
  context: [quotes.step, terms],
  instructions: [
    quotes.instructions("pdf"),
    "Quote PDF: make the PDF with make_pdf, with the default terms unless the customer or a comment asks for others, and an email to the contact signed by step.flow.owner. Then submit_step.",
  ].join("\n"),
  tools: [makePdf, quotes.submitStep],
});
