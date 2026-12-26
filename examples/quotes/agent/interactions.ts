/** One interaction per step of a quote. Every export is registered (agent/station.ts). */
import { defineInteraction, defineResolver } from "@substation-ai/engine";
import { nameOf } from "@substation-ai/kits";
import { makePdf, quotes, setMenu } from "./tools.js";
import { menu as items, people, pricing } from "../server/seed.js";

const today = defineResolver({ name: "calendar", resolve: () => ({ today: new Date().toISOString().slice(0, 10), weekday: new Date().toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" }) }) });

/** The rules every quote works under: currency, VAT, discounts and who signs them off, the default terms. */
const terms = defineResolver({
  name: "terms",
  resolve: () => ({
    prices: `${pricing.currency}, ${pricing.vat}% VAT included.`,
    discounts: `Up to 10% off the truck when the customer asks for a good price; more only when a person asks. Over ${pricing.signOffOver}% needs ${nameOf(people, pricing.approver)} to sign the menu off too. The maximum is ${pricing.maxDiscount}%.`,
    paymentTerms: pricing.paymentTerms,
    validDays: pricing.validDays,
  }),
});
const menuItems = defineResolver({ name: "menu", resolve: () => items });

const SHORT = "Write the summary to your colleague in one or two short sentences, under 160 characters.";

export const party = defineInteraction({
  name: "quote.party",
  trigger: quotes.trigger("party"),
  context: [quotes.step, today],
  instructions: [
    quotes.instructions("party"),
    "The party: Crumb & Co. rents out food trucks. Fill the fields from the customer's request and from people's comments. Never guess: a wrong address or a missed allergy ruins a party.",
    `${SHORT} If date, guests or place is missing, ask for those as one question; otherwise ask about allergies if they are missing.`,
  ].join("\n"),
  tools: [quotes.setField, quotes.submitStep],
});

export const menu = defineInteraction({
  name: "quote.menu",
  trigger: quotes.trigger("menu"),
  context: [quotes.step, terms, menuItems],
  instructions: [
    quotes.instructions("menu"),
    "Truck and menu: from the approved party (earlierSteps), pick one truck and what it serves, with set_menu: a portion of each food and drink per guest. Avoid everything the guests are allergic to. If allergies are missing, avoid nuts. No discount unless there is a reason (terms.discounts); say why on the line. If a call is refused, do what is allowed and say what you left out.",
    `Then submit_step. ${SHORT} Name the total and any discount that needs a sign-off.`,
  ].join("\n"),
  tools: [setMenu, quotes.submitStep],
});

export const quote = defineInteraction({
  name: "quote.quote",
  trigger: quotes.trigger("quote"),
  context: [quotes.step, terms],
  instructions: [
    quotes.instructions("quote"),
    `The quote: make the PDF with make_pdf, with the default terms unless the customer or a comment asks for others, and an email to the customer signed by step.flow.owner at Crumb & Co. Then submit_step. ${SHORT}`,
  ].join("\n"),
  tools: [makePdf, quotes.submitStep],
});
