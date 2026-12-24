/** The app's fixed data: the product catalogue, its pricing rules, the people, and an example request to try. */
import type { Person } from "@substation-ai/kits";

export interface Product { sku: string; name: string; price: number; stock: number }

export const catalogue: Product[] = [
  { sku: "DSK-160", name: "Sit-stand desk, 160 × 80 cm", price: 1190, stock: 40 },
  { sku: "CHR-ERG", name: "Ergonomic office chair", price: 640, stock: 60 },
  { sku: "SCR-ACU", name: "Acoustic desk screen, 160 cm", price: 310, stock: 25 },
  { sku: "PED-MOB", name: "Mobile pedestal, 3 drawers", price: 260, stock: 30 },
  { sku: "LMP-LED", name: "LED desk lamp", price: 89, stock: 200 },
];

/**
 * Pricing rules: prices in `currency`, excluding `vat` %. A discount over `signOffOver` % needs `approver` to sign the
 * offer off too; none may exceed `maxDiscount` %. Quotes use the default terms unless the customer or a comment asks otherwise.
 */
export const pricing = { currency: "EUR", vat: 25, signOffOver: 15, approver: "u_lena", maxDiscount: 30, paymentTerms: "30 days net", validDays: 30 };

export const people: Person[] = [
  { id: "u_sam", name: "Sam (Sales)" },
  { id: "u_lena", name: "Lena (Sales manager)" },
];

export const exampleRequest = {
  title: "Office furniture for Nordlys Design",
  request: `From: Maja Lindqvist <maja.lindqvist@nordlys.example>
Subject: Quote for office furniture - Nordlys Design, Oslo

Hi,

We're moving into a new office in March and need a quote for:
- 24 sit-stand desks (160 cm)
- 24 ergonomic chairs
- 6 acoustic screens

We'd need everything delivered by 1 March 2027. Could you give us your best price on the desks? We're comparing two suppliers.

Best regards,
Maja Lindqvist
Office manager, Nordlys Design AS
+47 912 34 567`,
};
