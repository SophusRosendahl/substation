/**
 * The scripted agent for examples/quotes (Crumb & Co., food trucks): reads any
 * request loosely, and never makes up what it does not
 * find. The party: fill the fields, ask for what is missing. Truck and menu:
 * by food wishes, guests and allergies; "make the truck discount 20%",
 * "add ice cream", "no lemonade" change only that. The quote: the PDF and email.
 */
import type { ToolCall, ToolOutcome } from "./script.js";

const call = (name: string, args: Record<string, unknown>): ToolCall => ({ name, args });

interface Line { sku: string; qty: number; discount: number; why?: string }
interface Step {
  stepId: string;
  step: string;
  customerRequest: string;
  fields: { name: string; status: string; value?: string }[];
  data?: { lines?: (Line & Record<string, unknown>)[]; versions?: unknown[] };
  earlierSteps: { step: string; fields: Record<string, string | null>; data?: { net?: number } }[];
}

/** A section of the prompt's context, parsed: the last one, as input that arrives mid-run brings the updated section with it. */
function section<T>(prompt: string, name: string): T | undefined {
  const at = prompt.lastIndexOf(`### ${name}\n`);
  if (at < 0) return undefined;
  const body = prompt.slice(at + name.length + 5);
  try {
    return JSON.parse(body.slice(0, body.indexOf("\n}") + 2)) as T;
  } catch {
    return undefined;
  }
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "12 June", "June 12th" or 2027-06-12, as the next such day after today. */
function dateIn(text: string, today: string): string | undefined {
  const iso = /\b\d{4}-\d{2}-\d{2}\b/.exec(text)?.[0];
  if (iso) return iso;
  const dayFirst = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}\\b(?:,? (20\\d\\d))?`, "i").exec(text);
  const monthFirst = new RegExp(`\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (20\\d\\d))?`, "i").exec(text);
  const [day, month, year] = dayFirst ? [dayFirst[1]!, dayFirst[2]!, dayFirst[3]] : monthFirst ? [monthFirst[2]!, monthFirst[1]!, monthFirst[3]] : [];
  if (!day || !month || Number(day) < 1 || Number(day) > 31) return undefined;
  const rest = `${String(MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
  const thisYear = Number(today.slice(0, 4));
  return `${year ?? (`${thisYear}-${rest}` >= today ? thisYear : thisYear + 1)}-${rest}`;
}

const FOODS: [RegExp, string][] = [[/\btacos?\b/i, "tacos"], [/\bpizzas?\b/i, "pizza"], [/\bchurros?\b/i, "churros"], [/\bice[ -]?creams?\b/i, "ice cream"], [/\bfruit\b/i, "fruit"], [/\blemonade\b/i, "lemonade"]];
const foodsIn = (text: string) => FOODS.filter(([re]) => re.test(text)).map(([, name]) => name);

/** What the text says about the party. A field it does not mention is not there. */
function partyIn(text: string, today: string): Record<string, string> {
  const found: Record<string, string | undefined> = {};
  const from = /^From:\s*([^<\n]+?)\s*<([^>]+)>/im.exec(text);
  found.customer = from?.[1] ?? /\b(?:I'm|I am|my name is|this is)\s+([A-Z][a-z]+(?: [A-Z][a-z]+)?)/.exec(text)?.[1] ?? /(?:regards|thanks|cheers|best|love),?\s*\n+\s*([A-Z][a-z]+(?: [A-Z][a-z]+)?)/i.exec(text)?.[1];
  found.email = from?.[2] ?? /[\w.+-]+@[\w-]+\.[\w.]*\w/.exec(text)?.[0];
  const turns = /\b([A-Z][a-z]+) (?:turns|is turning|will be) (\d{1,3})\b/.exec(text);
  const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
  const kind = /\b(birthday|wedding|graduation|christening|office party|summer party|party)\b/i.exec(text)?.[1];
  found.occasion = turns ? `${turns[1]}'s ${ordinal(Number(turns[2]))} birthday` : kind && capital(kind.toLowerCase());
  found.date = dateIn(text, today);
  const groups = [...text.matchAll(/\b(\d{1,4})\s+(kids|children|grown-?ups|adults|guests|people|friends|persons)\b/gi)].map((m) => `${m[1]} ${m[2]!.toLowerCase()}`);
  found.guests = groups.length ? groups.join(" and ") : undefined;
  const street = /\b(?:\d{1,4}[A-Za-z]? (?:[A-Z][a-z]+ )+(?:Road|Street|Avenue|Lane|Park|Square|Way)|(?:[A-Z][a-z]+ )+(?:Road|Street|Avenue|Lane|Park|Square|Way)(?: \d{1,4}[A-Za-z]?)?)/.exec(text)?.[0];
  const spot = /\b(?:in|at) (?:our|my|the) ((?:back ?)?(?:garden|yard|park|school|office|beach|farm|house|driveway))\b/i.exec(text)?.[1];
  found.place = spot && street ? `${capital(spot.toLowerCase())}, ${street}` : (street ?? (spot && capital(spot.toLowerCase())));
  const foods = foodsIn(text);
  found.food = foods.length ? capital(foods.join(", ")) : undefined;
  if (/\bno (?:known )?allerg|\bnobody (?:has|is) (?:any )?allerg/i.test(text)) found.allergies = "none";
  else if (/allerg|intoleran|can(?:'|’)?t (?:have|eat)|cannot (?:have|eat)|c(?:o)?eliac|\bvegan\b|[- ]free\b/i.test(text)) {
    const what = [[/nut/i, "nuts"], [/dairy|milk|lactose|vegan/i, "dairy"], [/gluten|wheat|c(?:o)?eliac/i, "gluten"]].flatMap(([re, name]) => ((re as RegExp).test(text) ? [name as string] : []));
    const who = /\b((?:[A-Z][a-z]+['’]s )(?:cousin|friend|brother|sister|mum|dad|grandma|grandpa)|[A-Z][a-z]+)\s+(?:can(?:'|’)?t|cannot|is allergic|has an? )/.exec(text)?.[1];
    if (what.length) found.allergies = `${what.join(", ")}${who ? ` (${who})` : ""}`;
  }
  return Object.fromEntries(Object.entries(found).filter((e): e is [string, string] => !!e[1]));
}

/** The part of an answer that names a place, when no address is in it: short, and nothing else it knows or a request. */
function placeIn(answer: string, today: string): string | undefined {
  const parts = answer.split(/[.;,!?\n]+/).map((p) => p.trim()).filter(Boolean);
  const place = parts.find((p) =>
    p.split(/\s+/).length <= 5 && !/[%€$]|allerg/i.test(p) && !Object.keys(partyIn(p, today)).length &&
    !/^(yes|no|nope|none|ok|okay|hi|hello|thanks|thank you|please|we|i|they|he|she|it|make|change|add|use|give|remove|skip|drop|can|could|what|how|why)\b/i.test(p) &&
    // Among other answers, only a name counts.
    (parts.length === 1 || /^\p{Lu}/u.test(p)));
  return place && capital(place);
}

const ASK: Record<string, string> = { date: "what day is it", guests: "how many guests are coming", place: "where is it" };
const listed = (parts: string[], and = " and ") => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")}${and}${parts.at(-1)}` : (parts[0] ?? ""));
const euro = (n: number) => `€${n.toLocaleString("en-GB", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const ONLY = "I'm the scripted agent, so I missed that.";

export function foodTruckStep(prompt: string, request: string, turn: number, results: ToolOutcome[]): ToolCall[] {
  const step = section<Step>(prompt, "step");
  const at = (turns: ToolCall[][]) => turns[Math.min(turn, turns.length - 1)]!;
  if (!step) return [call("finish", { outcome: "failed", summary: "I'm the scripted agent, and I could not read this step." })];
  const { stepId } = step;
  const submit = (summary: string) => call("submit_step", { stepId, summary });
  const done = (summary: string) => [call("finish", { outcome: "done", summary })];
  // A person's comment, or the step just handed over.
  const comment = /^Work on the /.test(request) ? undefined : request.replace(/@agent\b/gi, "").trim();

  if (step.step === "party") {
    const today = section<{ today: string }>(prompt, "calendar")?.today ?? "";
    const now = Object.fromEntries(step.fields.filter((f) => f.value).map((f) => [f.name, f.value!]));
    const fresh = step.fields.some((f) => f.status === "to fill");
    const said = fresh ? partyIn(step.customerRequest, today) : {};
    const told = comment ? partyIn(comment, today) : {};
    // An answer to its own question: a place that is not an address ("Kødbyen"), or "no" to allergies.
    if (comment && !fresh) {
      if (!now.place && !told.place) told.place = placeIn(comment, today) ?? "";
      if (!told.place) delete told.place;
      if (!Object.keys(told).length && !now.allergies && /^(no|nope|none|nobody|no one)\b/i.test(comment)) told.allergies = "none";
    }
    const known = { ...now, ...said, ...told };
    const names = step.fields.map((f) => f.name).filter((f) => fresh || told[f]);
    if (!names.length) return at([[submit(`${ONLY} Try "It's in our garden, Elm Road 4, and Mia's cousin can't have nuts".`)], done("Asked for the details again.")]);
    const set = names.map((f) => call("set_field", { stepId, field: f, value: known[f] ?? null, source: told[f] ? "your comment" : known[f] ? "their message" : "they don't say" }));
    const missing = Object.keys(ASK).filter((f) => !known[f]);
    const questions = [...missing.map((f) => ASK[f]!), ...(!known.allergies && missing.length < 3 ? ["does anyone have allergies"] : [])];
    const what = known.occasion ?? "a party";
    const summary = questions.length ? `${missing.length === 3 ? "Happy to help!" : `${what}, got it.`} ${capital(listed(questions, ", and "))}?` : `All set: ${what}, ${known.guests}. Ready for the menu.`;
    return at([
      ...(fresh ? [[call("report_progress", { message: "Reading the message…" }), ...set.slice(0, 4)], set.slice(4)] : [set]),
      [submit(summary)],
      done(questions.length ? "Filled the party; some details are missing." : "Filled the party."),
    ]);
  }

  const party = step.earlierSteps.find((s) => s.step === "party")?.fields ?? {};
  if (step.step === "menu") {
    const guests = [...(party.guests ?? "").matchAll(/\d+/g)].reduce((n, m) => n + Number(m[0]), 0) || 20;
    const allergies = (party.allergies ?? "").toLowerCase();
    const avoid = { nuts: !party.allergies || allergies.includes("nut"), dairy: allergies.includes("dairy"), gluten: allergies.includes("gluten") };
    const sweet = (name: string) =>
      name === "ice cream" ? (avoid.dairy ? "FRUIT" : "ICE") : name === "churros" ? (avoid.gluten ? "FRUIT" : !avoid.nuts ? "CHURRO-PNUT" : avoid.dairy ? "FRUIT" : "CHURRO-CHOC") : name === "fruit" ? "FRUIT" : "LEMON";
    const portion = (sku: string): Line => ({ sku, qty: guests, discount: 0 });
    /** The menu for the wishes on the party step. */
    const first = (): Line[] => {
      const wishes = foodsIn(party.food ?? "");
      const main = wishes.includes("pizza") && !avoid.dairy && !avoid.gluten ? "PIZZA" : wishes.length === 1 && wishes[0] === "ice cream" && !avoid.dairy ? "ICE" : "TACO";
      const deal = /\b(good|best|nice|better) (price|deal)|discount|budget|cheap/i.test(step.customerRequest);
      const truck: Line = { sku: `TRK-${main}`, qty: 1, discount: deal ? 10 : 0, ...(deal ? { why: "They asked for a good price" } : {}) };
      const extras = [...wishes.filter((w) => !["tacos", "pizza"].includes(w)), "lemonade"].map(sweet);
      return [truck, ...[...new Set([main, ...extras])].map(portion)];
    };
    const current: Line[] = step.data?.lines?.map(({ sku, qty, discount, why }) => ({ sku, qty, discount, ...(why ? { why } : {}) })) ?? first();
    let lines = current;
    let said: string | undefined;
    const percent = Number(/(\d+)\s*(?:%|percent)/i.exec(comment ?? "")?.[1] ?? Number.NaN);
    if (comment && step.data) {
      const without = /\b(?:no|without|remove|skip|drop)\b/i.test(comment);
      if (Number.isFinite(percent)) {
        lines = current.map((l) => (l.sku.startsWith("TRK-") ? { sku: l.sku, qty: 1, discount: percent, why: "Asked for in a comment" } : l));
        said = `The truck is ${percent}% off.`;
      } else if (/peanut/i.test(comment) && !without) {
        lines = [...current.filter((l) => !l.sku.startsWith("CHURRO-")), portion("CHURRO-PNUT")];
        said = "Peanut caramel churros it is.";
      } else if (foodsIn(comment).length) {
        const skus = foodsIn(comment).map((f) => ({ tacos: "TACO", pizza: "PIZZA" })[f] ?? sweet(f));
        lines = without ? current.filter((l) => !skus.includes(l.sku)) : [...current.filter((l) => !skus.includes(l.sku)), ...skus.map(portion)];
        said = without ? `Took ${listed(foodsIn(comment))} off the menu.` : `Added ${listed(foodsIn(comment))}.`;
      }
      if (!said) return at([[submit(`${ONLY} Try "Make the truck discount 20%" or "Add ice cream".`)], done("Asked for the change again.")]);
    }
    const tried = results.filter((r) => r.name === "set_menu");
    const denied = (r: ToolOutcome | undefined) => !!r && (r.isError || /^Denied/.test(r.text));
    if (!tried.length) return [call("report_progress", { message: comment ? "Changing the menu…" : "Picking a truck and a menu…" }), call("set_menu", { stepId, lines })];
    // Refused for an allergy: leave the menu as it was.
    if (!results.some((r) => r.name === "submit_step")) {
      const last = tried.at(-1)!;
      const net = Number(/"net":\s*([\d.]+)/.exec(last.text)?.[1] ?? Number.NaN);
      const total = Number.isFinite(net) ? ` ${euro(net)} in total.` : "";
      if (denied(last)) {
        const [, item, what] = /(?:Denied:\s*)?([^:]+?) contains (.+?)[,;]/.exec(last.text) ?? [];
        return [submit(item ? `I can't: ${item.toLowerCase()} has ${what} in it, and a guest is allergic. The menu stays as it was.` : "I couldn't change the menu, so it stays as it was.")];
      }
      const nuts = allergies.includes("nut") ? " Nothing with nuts." : "";
      return [submit(said ? `${said}${total}` : `${lines[0]!.sku === "TRK-PIZZA" ? "Pizza" : lines[0]!.sku === "TRK-ICE" ? "Ice cream" : "Taco"} truck for ${guests}.${nuts}${total}`)];
    }
    return done("The menu is ready to sign off.");
  }

  const customer = (party.customer ?? "").split(" ")[0] || "there";
  const what = party.occasion ?? "your party";
  const days = Number(/(\d+) days/i.exec(comment ?? "")?.[1] ?? 14);
  const allergy = !party.allergies ? "Does anyone have allergies? Let us know and we'll adapt the menu." : party.allergies === "none" ? "Bring your appetite!" : `We've kept the menu free of ${party.allergies.replace(/\s*\(.*\)/, "")}.`;
  if (comment && !/\d+ days/i.test(comment)) return at([[submit(`${ONLY} Try "Make it valid for 30 days".`)], done("Asked for the change again.")]);
  return at([
    [
      call("report_progress", { message: "Making the quote…" }),
      call("make_pdf", {
        stepId,
        paymentTerms: "after the party, within 14 days",
        validDays: days,
        note: `We can't wait to park up for ${what}! ${allergy}`,
        email: {
          subject: `Your food truck for ${what}`,
          body: `Hi ${customer},\n\nThe truck is ready to roll! Your quote for ${what} is attached. It's valid for ${days} days.\n\n${allergy}\n\nSee you at the party,\nCrumb & Co.`,
        },
      }),
    ],
    [submit(comment ? `Done: the quote is now valid for ${days} days.` : `The quote and an email to ${customer === "there" ? "the customer" : customer} are ready. Nothing is sent yet.`)],
    done("Made the quote and drafted the email."),
  ]);
}
