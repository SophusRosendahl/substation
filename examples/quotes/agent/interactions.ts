/** One interaction per step of a quote. Every export is registered (agent/engine.ts). */
import { defineInteraction, defineResolver } from "@agentos/core";
import { makePdf, quotes, setOfferLines } from "./actions.js";
import { catalogue, pricing } from "./seed.js";

const catalogueResolver = defineResolver({ name: "catalogue", resolve: () => ({ products: catalogue, currency: "EUR", pricing }) });

export const intake = defineInteraction({
  name: "quote.intake",
  trigger: quotes.trigger("intake"),
  context: [quotes.step],
  instructions: [quotes.instructions, "Intake: fill the fields from the customer's request (its text and files). Change nothing else."].join("\n"),
  actions: [quotes.setField, quotes.submitStep],
});

export const offer = defineInteraction({
  name: "quote.offer",
  trigger: quotes.trigger("offer"),
  context: [quotes.step, catalogueResolver],
  instructions: [
    quotes.instructions,
    "Products and prices: answer each requested item in the intake (earlierSteps) with a catalogue product, with set_offer_lines. List price unless the request gives a reason for a discount; keep discounts modest and say why. Then submit_step, naming the total and any discount that needs the sales manager.",
  ].join("\n"),
  actions: [setOfferLines, quotes.submitStep],
});

export const pdf = defineInteraction({
  name: "quote.pdf",
  trigger: quotes.trigger("pdf"),
  context: [quotes.step],
  instructions: [quotes.instructions, "Quote PDF: make the PDF with make_pdf, with the terms and an email to the contact, then submit_step."].join("\n"),
  actions: [makePdf, quotes.submitStep],
});
