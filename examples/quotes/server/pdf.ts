/** The quote as a one-page PDF (pdf-lib): customer, lines, totals with VAT, terms. */
import type { Flow } from "@substation/kits";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import type { Offer, PdfVersion } from "../agent/actions.js";
import { pricing } from "../agent/seed.js";

const eur = (n: number) => `${pricing.currency} ${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const NAVY = rgb(0.09, 0.16, 0.33);
const GREY = rgb(0.4, 0.4, 0.45);

export async function quotePdf(flow: Flow, version: PdfVersion): Promise<Uint8Array> {
  const field = (name: string) => flow.steps[0]!.fields[name]?.value ?? "";
  const offer = flow.steps.find((s) => s.name === "offer")?.data as Offer;
  const doc = await PDFDocument.create();
  doc.setTitle(`Quotation ${flow.id}`);
  const page = doc.addPage([595, 842]); // A4
  const [regular, bold] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
  // WinAnsi fonts: replace what they cannot draw.
  const safe = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, (c) => ({ "×": "x", "–": "-", "—": "-", "’": "'", "€": "EUR " })[c] ?? "?");
  const text = (s: string, x: number, y: number, o: { size?: number; font?: typeof bold; color?: typeof NAVY; right?: boolean } = {}) => {
    const font = o.font ?? regular, size = o.size ?? 10, str = safe(s);
    page.drawText(str, { x: o.right ? x - font.widthOfTextAtSize(str, size) : x, y, size, font, color: o.color ?? rgb(0.1, 0.1, 0.12) });
  };

  page.drawRectangle({ x: 0, y: 772, width: 595, height: 70, color: NAVY });
  text("Fjord Office Supply", 48, 808, { size: 16, font: bold, color: rgb(1, 1, 1) });
  text(`QUOTATION  ${flow.id}  v${version.n}`, 547, 808, { size: 10, font: bold, color: rgb(1, 1, 1), right: true });
  const issued = new Date(version.at);
  const valid = new Date(issued.getTime() + version.validDays * 86_400_000);
  text(`Issued ${issued.toISOString().slice(0, 10)}  ·  valid until ${valid.toISOString().slice(0, 10)}`, 547, 788, { size: 9, color: rgb(0.85, 0.88, 0.95), right: true });

  let y = 735;
  text("For", 48, y, { size: 9, color: GREY });
  for (const line of [field("company"), field("contact"), field("email"), field("deliveryAddress") || "Delivery address to be confirmed"]) text(line, 48, (y -= 14), { font: line === field("company") ? bold : regular });
  text("Needed by", 400, 735, { size: 9, color: GREY });
  text(field("neededBy") || "-", 400, 721);

  y -= 40;
  // Right edges of the number columns: qty, list, discount, net.
  const right = [300, 390, 450, 547];
  page.drawLine({ start: { x: 48, y: y + 14 }, end: { x: 547, y: y + 14 }, thickness: 1, color: NAVY });
  text("Product", 48, y, { size: 9, font: bold, color: NAVY });
  ["Qty", "List", "Discount", "Net"].forEach((h, i) => text(h, right[i]!, y, { size: 9, font: bold, color: NAVY, right: true }));
  for (const l of offer.lines) {
    y -= 20;
    text(`${l.name} (${l.sku})`, 48, y);
    [String(l.qty), eur(l.price), l.discount ? `${l.discount}%` : "-", eur(l.net)].forEach((v, i) => text(v, right[i]!, y, { right: true }));
  }
  const vat = Math.round(offer.net * pricing.vat) / 100;
  y -= 16;
  page.drawLine({ start: { x: 330, y }, end: { x: 547, y }, thickness: 0.5, color: GREY });
  for (const [label, value, strong] of [["Total excl. VAT", offer.net, false], [`VAT ${pricing.vat}%`, vat, false], ["Total incl. VAT", offer.net + vat, true]] as const) {
    text(label, 330, (y -= 18), { font: strong ? bold : regular });
    text(eur(value), 547, y, { right: true, font: strong ? bold : regular });
  }

  y -= 48;
  text("Terms", 48, y, { size: 9, color: GREY });
  text(`Payment ${version.paymentTerms}. Prices in ${pricing.currency}. Valid for ${version.validDays} days.`, 48, (y -= 14));
  for (const line of version.note.match(/.{1,95}(\s|$)/g) ?? []) text(line.trim(), 48, (y -= 14));
  text("Fjord Office Supply · a fictional company for the Substation demo", 48, 40, { size: 8, color: GREY });
  return doc.save();
}
