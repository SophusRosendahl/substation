/** Crumb & Co.'s fixed data: the trucks and the menu, the price rules, the people, and an example request to try. */
import type { Person } from "@substation-ai/kits";

/** What a guest can be allergic to, as the menu lists it. */
export const ALLERGENS = ["nuts", "dairy", "gluten"] as const;
export type Allergen = (typeof ALLERGENS)[number];
/** `per`: a truck is hired once; food and drinks are priced per portion. */
export interface MenuItem { sku: string; name: string; emoji: string; per: "party" | "portion"; price: number; contains: Allergen[] }

export const menu: MenuItem[] = [
  { sku: "TRK-TACO", name: "Taco truck, 3 hours", emoji: "🌮", per: "party", price: 450, contains: [] },
  { sku: "TRK-PIZZA", name: "Pizza truck, 3 hours", emoji: "🍕", per: "party", price: 490, contains: [] },
  { sku: "TRK-ICE", name: "Ice cream truck, 2 hours", emoji: "🍦", per: "party", price: 320, contains: [] },
  { sku: "TACO", name: "Two tacos and corn on the cob", emoji: "🌮", per: "portion", price: 11, contains: [] },
  { sku: "PIZZA", name: "Wood-fired pizza", emoji: "🍕", per: "portion", price: 10, contains: ["dairy", "gluten"] },
  { sku: "CHURRO-CHOC", name: "Churros with chocolate dip", emoji: "🍫", per: "portion", price: 4.5, contains: ["dairy", "gluten"] },
  { sku: "CHURRO-PNUT", name: "Churros with peanut caramel", emoji: "🥜", per: "portion", price: 4.5, contains: ["nuts", "gluten"] },
  { sku: "ICE", name: "Ice cream cup", emoji: "🍨", per: "portion", price: 4, contains: ["dairy"] },
  { sku: "FRUIT", name: "Rainbow fruit cup", emoji: "🍉", per: "portion", price: 3.5, contains: [] },
  { sku: "LEMON", name: "Homemade lemonade", emoji: "🍋", per: "portion", price: 2.5, contains: [] },
];

/**
 * Price rules: prices in `currency`, `vat` % included. A discount over `signOffOver` % needs `approver` to sign the menu
 * off too; none may exceed `maxDiscount` %. Quotes use the default terms unless the customer or a comment asks otherwise.
 */
export const pricing = { currency: "EUR", vat: 25, signOffOver: 15, approver: "u_lena", maxDiscount: 30, paymentTerms: "after the party, within 14 days", validDays: 14 };

/** The team. v0 has no auth: you are Sam, or Lena. */
export const people: Person[] = [
  { id: "u_sam", name: "Sam (Bookings)" },
  { id: "u_lena", name: "Lena (Kitchen boss)" },
];

export const exampleRequest = {
  request: `From: Jonas Berg <jonas.berg@example.com>
Subject: TACO TRUCK!!!

Hi Crumb & Co.,

Mia turns 8 on Saturday 12 June and she has demanded a taco truck. We'll be about 25 kids and 10 grown-ups.

And churros. She was very clear about the churros.

Can you do us a good price?

Jonas (Mia's dad)`,
};
