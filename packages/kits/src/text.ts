/**
 * Text documents the agent reads and edits by exact quote: `read_document`,
 * `propose_edit` (quotes checked against the current text, every problem
 * reported at once, the users' approval rules as its policy) and the
 * `document` / `related` resolvers. The app keeps the documents; it passes
 * a store.
 */
import { defineAction, defineResolver, StaleError, type LogEvent, type PolicyContext, type PolicyDecision, type PolicyVerdict } from "@substation/core";
import { z } from "zod";
import { plainId } from "./shared.js";

export interface TextBlock { id: string; text: string }
export interface TextDoc { id: string; title: string; blocks: TextBlock[]; related?: string[] }
/** One edit: an exact quote of the current text and its replacement. */
export interface Edit { find: string; replace: string }
/**
 * An approval rule your users set: what happens to the agent's edits in a
 * document, or in one section (block) of it. `auto` applies them, `propose`
 * asks a human first, `deny` refuses them.
 */
export interface EditRule { docId: string; blockId?: string; decision: PolicyDecision; note?: string }

export interface DocumentStore {
  get(id: string): TextDoc | undefined;
  list(): { id: string; title: string }[];
  /** Saves new text for the blocks given, in one write. */
  saveBlocks(docId: string, blocks: TextBlock[]): void;
}

export interface TextDocumentsOptions {
  /** The document a run is about, from its trigger; the `document` and `related` resolvers use it. */
  docOf?: (trigger: LogEvent) => string | undefined;
  /** The users' approval rules for a document. */
  rules?: (docId: string) => EditRule[];
  /**
   * What happens to an edit no rule covers. Default: propose. Return "auto",
   * with the reason, e.g. when the person asked for direct edits
   * (`commentThreads(...).editMode`) or the edit is trivial.
   */
  fallback?: (ctx: PolicyContext, edit: Edit & { section: string }) => { decision: "auto" | "propose"; reason?: string };
}

/** Where an edit lands in the document as it is now. */
interface Placement { edit: number; block: TextBlock; start: number; end: number; replace: string }

const strictness: Record<PolicyDecision, number> = { auto: 0, propose: 1, deny: 2 };
const strictest = <T extends { decision: PolicyDecision }>(list: T[]): T | undefined =>
  list.reduce<T | undefined>((a, b) => (!a || strictness[b.decision] > strictness[a.decision] ? b : a), undefined);
/** Ignores the differences models most often get wrong when quoting: curly quotes, dashes, spacing. */
const loose = (s: string) =>
  s.replace(/[\u2018\u2019\u201B\u2032]/g, "'").replace(/[\u201C\u201D\u201F\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim();
const short = (s: string, n = 80) => JSON.stringify(s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A readable name for a section: "§7 Limitation of Liability" for "7. Limitation of Liability. …", else its lead-in, else its id. */
export function sectionName(block: TextBlock | undefined, fallback = ""): string {
  if (!block) return fallback;
  const numbered = /^(\d+)\.\s+([^.]+)\./.exec(block.text);
  return numbered ? `§${numbered[1]} ${numbered[2]}` : (/^([^.]{1,60})\./.exec(block.text)?.[1] ?? block.id);
}

/**
 * Resolves every edit against the document as it is now, never against the
 * result of an earlier edit, so each edit lands exactly where its quote is.
 * Returns where each edit applies, or every problem found (numbered), with
 * enough detail for the agent to fix all of them in one go.
 */
export function placeEdits(doc: TextDoc, edits: Edit[]): { placements: Placement[]; problems: string[] } {
  const { blocks } = doc;
  const where = (b: TextBlock) => `${sectionName(b)} (${b.id})`;
  const placements: Placement[] = [];
  const problems: string[] = [];
  edits.forEach(({ find, replace }, i) => {
    const n = `Edit ${i + 1} of ${edits.length}`;
    if (find === replace) return problems.push(`${n}: replace is the same as find, so it changes nothing. Drop it or change the replacement.`);
    const hits = blocks.flatMap((block) => {
      const found: Placement[] = [];
      for (let at = block.text.indexOf(find); at >= 0; at = block.text.indexOf(find, at + 1)) found.push({ edit: i, block, start: at, end: at + find.length, replace });
      return found;
    });
    if (hits.length === 1) return placements.push(hits[0]!);
    if (hits.length > 1) {
      const sections = [...new Set(hits.map((h) => where(h.block)))].join(", ");
      return problems.push(`${n}: ${short(find)} occurs ${hits.length} times (in ${sections}). Quote a longer passage so it is unique.`);
    }
    const target = loose(find);
    if (!blocks.some((b) => loose(b.text).includes(target)) && loose(blocks.map((b) => b.text).join(" ")).includes(target)) {
      return problems.push(`${n}: ${short(find)} spans two sections. A quote must lie within one section; split it into one edit per section.`);
    }
    problems.push(`${n}: ${short(find)} is not in doc:${doc.id}.${closest(blocks, find, where)} Quote the current text exactly, character for character.`);
  });
  // Every edit is resolved against the same text, so no two may touch the same characters.
  let reach: Placement | undefined; // in the current block, the edit that reaches furthest so far
  for (const p of [...placements].sort((a, b) => a.block.id.localeCompare(b.block.id) || a.start - b.start)) {
    if (reach?.block === p.block && p.start < reach.end) {
      const [a, b] = [reach.edit, p.edit].sort((x, y) => x - y).map((x) => x + 1);
      const same = edits[reach.edit]!.find === edits[p.edit]!.find;
      problems.push(`Edits ${a} and ${b} ${same ? "quote the same text" : "overlap"} in ${where(p.block)}; merge them into one edit.`);
    }
    if (reach?.block !== p.block || p.end > reach.end) reach = p;
  }
  return { placements, problems };
}

/** The document text that best matches a quote that was not found: the longest matching start, then where it differs. */
function closest(blocks: TextBlock[], find: string, where: (b: TextBlock) => string): string {
  const hint = blocks.some((b) => loose(b.text).includes(loose(find))) ? " It differs only in quote marks, dashes or spacing." : "";
  let lo = 0;
  let hi = find.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (blocks.some((b) => b.text.includes(find.slice(0, mid)))) lo = mid;
    else hi = mid - 1;
  }
  if (lo < 10) return hint;
  const prefix = find.slice(0, lo);
  const block = blocks.find((b) => b.text.includes(prefix))!;
  const at = block.text.indexOf(prefix);
  const text = block.text.slice(at, at + Math.max(find.length, lo + 20));
  const tail = prefix.length > 30 ? prefix.slice(-30).replace(/^\S*\s/, "…") : prefix;
  return ` Closest text, in ${where(block)}: ${short(text, 160)}; yours differs after ${short(tail)}.${hint}`;
}

export function textDocuments(store: DocumentStore, options: TextDocumentsOptions = {}) {
  const valid = () => `Valid ids: ${store.list().map((d) => d.id).join(", ")}.`;
  const docOrStale = (docId: string) => {
    const doc = store.get(docId);
    if (!doc) throw new StaleError(`No document ${docId}. ${valid()}`);
    return doc;
  };
  /** The block that contains `find`, if exactly one does. */
  const locate = (doc: TextDoc, find: string) => {
    const hits = doc.blocks.filter((b) => b.text.includes(find));
    return hits.length === 1 ? hits[0] : undefined;
  };
  const describe = (doc: TextDoc, rule: EditRule) =>
    `${rule.blockId ? sectionName(doc.blocks.find((b) => b.id === rule.blockId), rule.blockId) : "the whole document"} in ${doc.title}${rule.note ? ` ("${rule.note}")` : ""}`;

  /**
   * The users' rules for edits. For each edit the most specific scope with a
   * rule decides: a section rule over the document rule (several in one scope:
   * the strictest). Where no rule applies, `fallback` decides. One verdict
   * covers the whole call, so across its edits the strictest decision wins.
   */
  function policy(docId: string, edits: Edit[], ctx: PolicyContext): PolicyVerdict {
    const doc = store.get(docId);
    const rules = doc ? (options.rules?.(docId) ?? []) : [];
    // A quote that matches no single section is not judged here: the check reports it to the agent.
    const verdicts = edits.flatMap((edit) => {
      const block = doc && locate(doc, edit.find);
      if (!doc || !block) return [];
      const section = sectionName(block);
      const rule = strictest(rules.filter((r) => r.blockId === block.id)) ?? strictest(rules.filter((r) => !r.blockId));
      if (!rule) {
        const { decision, reason } = options.fallback?.(ctx, { ...edit, section }) ?? { decision: "propose" };
        return { decision, reason: reason ?? (decision === "auto" ? `No rule covers ${section}, so it applies directly.` : `No rule covers ${section}, so edits need approval.`), section };
      }
      const effect = { auto: "apply edits directly", propose: "edits need approval", deny: "edits are not allowed" }[rule.decision];
      return { decision: rule.decision, reason: `Rule for ${describe(doc, rule)}: ${effect}.`, section };
    });
    const verdict = strictest(verdicts);
    if (!verdict) return { decision: "propose", reason: "No quoted text matches a single section yet." };
    if (verdict.decision !== "deny") return { decision: verdict.decision, reason: verdict.reason };
    const denied = verdicts.filter((v) => v.decision === "deny");
    const reason = [...new Set(denied.map((v) => v.reason))].join(" ");
    if (ctx.approvedBy) return { decision: "deny", reason };
    const others = denied.length < verdicts.length
      ? ` You may send the other edits again in a new propose_edit call, without the edits to ${[...new Set(denied.map((v) => v.section))].join(", ")}.`
      : "";
    return { decision: "deny", reason: `${reason} Nothing from this call was applied.${others}` };
  }

  const readDocument = defineAction({
    name: "read_document",
    description: "Read a document's full text, with a stable id per block. Use it to open related documents such as the playbook.",
    input: z.object({ docId: plainId("playbook").describe('document.id or an id from the related list, e.g. "playbook".') }),
    target: ({ docId }) => `doc:${docId}`,
    policy: "auto",
    readOnly: true,
    execute: ({ docId }) => {
      const doc = store.get(docId);
      if (!doc) throw new Error(`No document "${docId}". ${valid()}`);
      return doc;
    },
  });

  const proposeEdit = defineAction({
    name: "propose_edit",
    description:
      "Edit a document. Each edit quotes the exact current text to replace: copy it character for character from one section (block). Each quote must occur exactly once, and the edits in one call must not overlap. Fix the same issue everywhere it occurs in the document, in one call. The users' approval rules (document.rules) decide the whole call at once: leave out edits to sections whose rule does not allow them, and say what you left out. If a call is refused because of some sections, send the other edits again without them.",
    input: z.object({
      docId: plainId("contract").describe("document.id from the context."),
      edits: z.array(z.object({ find: z.string().min(1), replace: z.string(), rationale: z.string() })).min(1),
    }),
    target: ({ docId }) => `doc:${docId}`,
    label: ({ docId, edits }) => `${edits.length === 1 ? "1 edit" : `${edits.length} edits`} to the ${docId}`,
    policy: ({ docId, edits }, ctx) => policy(docId, edits, ctx),
    check: ({ docId, edits }) => {
      const { problems } = placeEdits(docOrStale(docId), edits);
      if (problems.length) throw new StaleError(problems.join(" "));
    },
    // Every quote is located in the text as it was before any of these edits, so a replacement is never matched by a later edit.
    execute: ({ docId, edits }) => {
      const { placements, problems } = placeEdits(docOrStale(docId), edits);
      if (problems.length) throw new StaleError(`The document changed since these edits were made. ${problems.join(" ")}`);
      const changed = [...new Set(placements.map((p) => p.block))].map((block) => ({
        id: block.id,
        // From the last edit to the first, so earlier offsets stay valid.
        text: placements.filter((p) => p.block === block).sort((a, b) => b.start - a.start).reduce((t, p) => t.slice(0, p.start) + p.replace + t.slice(p.end), block.text),
      }));
      store.saveBlocks(docId, changed);
      return { applied: edits.length };
    },
  });

  const docOf = (trigger: LogEvent) => {
    const id = options.docOf?.(trigger);
    return id ? store.get(id) : undefined;
  };
  /** The document the run is about: full text with block ids, and the users' rules for edits to it, so the agent can leave out what they refuse. */
  const document = defineResolver({
    name: "document",
    resolve: ({ trigger }) => {
      const doc = docOf(trigger);
      if (!doc) return null;
      const effect = { auto: "edits apply directly", propose: "edits need approval", deny: "no edits, not even proposals" };
      const rules = (options.rules?.(doc.id) ?? []).map((r) => `${r.blockId ? sectionName(doc.blocks.find((b) => b.id === r.blockId), r.blockId) : "Whole document"}: ${effect[r.decision]}${r.note ? ` (${r.note})` : ""}`);
      return { ...doc, rules: rules.length ? rules : "None: the app decides (usually a person approves each edit)." };
    },
  });
  /** Related documents as a list only; the agent opens them with read_document. */
  const related = defineResolver({
    name: "related",
    resolve: ({ trigger }) => (docOf(trigger)?.related ?? []).map((id) => ({ id, title: store.get(id)?.title ?? id })),
  });

  return { readDocument, proposeEdit, document, related, policy };
}
