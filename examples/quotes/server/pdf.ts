/** The quote as a cheerful one-page PDF (pdf-lib): the party, the menu, the total, the terms. */
import type { Flow } from "@substation-ai/kits";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import type { MenuOffer, PdfVersion } from "../agent/tools.js";
import { pricing } from "./seed.js";

const eur = (n: number) => `${pricing.currency} ${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** 2027-06-12 as "Saturday 12 June 2027". */
const day = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : iso);
const INK = rgb(0.2, 0.13, 0.1), GREY = rgb(0.5, 0.44, 0.4), RED = rgb(0.86, 0.27, 0.2), CREAM = rgb(1, 0.96, 0.88), WHITE = rgb(1, 1, 1);
const CONFETTI = [RED, rgb(0.98, 0.75, 0.2), rgb(0.2, 0.65, 0.6), rgb(0.95, 0.55, 0.65)];

export async function quotePdf(flow: Flow, version: PdfVersion): Promise<Uint8Array> {
  const field = (name: string) => flow.steps[0]!.fields[name]?.value ?? "";
  const offer = flow.steps.find((s) => s.name === "menu")?.data as MenuOffer;
  const doc = await PDFDocument.create();
  doc.setTitle(`Crumb & Co. quote ${flow.id}`);
  const page = doc.addPage([595, 842]); // A4
  const [regular, bold] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
  // WinAnsi fonts: replace what they cannot draw.
  const safe = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, (c) => ({ "×": "x", "–": "-", "—": "-", "’": "'", "€": "EUR " })[c] ?? "");
  const text = (s: string, x: number, y: number, o: { size?: number; font?: typeof bold; color?: typeof INK; right?: boolean } = {}) => {
    const font = o.font ?? regular, size = o.size ?? 10, str = safe(s);
    page.drawText(str, { x: o.right ? x - font.widthOfTextAtSize(str, size) : x, y, size, font, color: o.color ?? INK });
  };

  // The awning, with confetti under it.
  for (let i = 0; i < 12; i++) {
    const color = i % 2 ? WHITE : RED;
    page.drawRectangle({ x: i * 49.6, y: 800, width: 49.6, height: 42, color });
    page.drawEllipse({ x: i * 49.6 + 24.8, y: 800, xScale: 24.8, yScale: 14, color });
  }
  for (let i = 0; i < 40; i++) page.drawCircle({ x: (i * 137) % 595, y: 688 + ((i * 53) % 24), size: 1.6 + (i % 3), color: CONFETTI[i % 4]!, opacity: 0.55 });
  text("Crumb & Co.", 48, 742, { size: 26, font: bold, color: RED });
  text("Food trucks for people with something to celebrate", 48, 724, { size: 10, color: GREY });
  const issued = new Date(version.at);
  const valid = new Date(issued.getTime() + version.validDays * 86_400_000);
  text(`Quote ${flow.id}, v${version.n}`, 547, 742, { font: bold, right: true });
  text(`Valid until ${day(valid.toISOString().slice(0, 10))}`, 547, 726, { size: 9, color: GREY, right: true });

  let y = 660;
  text(field("occasion") || "Your party", 48, y, { size: 18, font: bold });
  const facts = [["When", day(field("date"))], ["Guests", field("guests")], ["Where", field("place")], ["For", [field("customer"), field("email")].filter(Boolean).join(", ")], ["Allergies", field("allergies") || "not mentioned: please tell us"]] as const;
  for (const [label, value] of facts) {
    y -= 18;
    text(label, 48, y, { color: GREY });
    text(value || "to be confirmed", 120, y);
  }

  y -= 40;
  // Right edges of the number columns: qty, price, discount, total.
  const right = [330, 410, 470, 547];
  page.drawRectangle({ x: 40, y: y - 7, width: 515, height: 22, color: CREAM });
  text("On the truck", 48, y, { size: 9, font: bold });
  ["Qty", "Each", "Discount", "Total"].forEach((h, i) => text(h, right[i]!, y, { size: 9, font: bold, right: true }));
  for (const l of offer.lines) {
    y -= 22;
    text(l.name, 48, y);
    [String(l.qty), eur(l.price), l.discount ? `${l.discount}%` : "-", eur(l.net)].forEach((v, i) => text(v, right[i]!, y, { right: true }));
  }
  y -= 14;
  page.drawLine({ start: { x: 330, y }, end: { x: 547, y }, thickness: 1, color: RED });
  text("Total", 330, (y -= 22), { size: 14, font: bold });
  text(eur(offer.net), 547, y, { size: 14, font: bold, right: true });
  text(`of which ${pricing.vat}% VAT ${eur(offer.net - offer.net / (1 + pricing.vat / 100))}`, 547, (y -= 15), { size: 9, color: GREY, right: true });

  y -= 44;
  for (const line of version.note.match(/.{1,90}(\s|$)/g) ?? []) text(line.trim(), 48, (y -= 15), { size: 11 });
  y -= 12;
  for (const line of `Pay ${version.paymentTerms}. This quote is valid for ${version.validDays} days.`.match(/.{1,100}(\s|$)/g) ?? []) text(line.trim(), 48, (y -= 14), { color: GREY });
  text("Crumb & Co. is a made-up company for the Substation demo", 48, 36, { size: 8, color: GREY });
  return doc.save();
}
