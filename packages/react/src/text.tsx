/**
 * A text artifact in blocks (paragraphs, sections), shown with the agent's
 * pending edits as tracked changes and the app's highlights (e.g. comment
 * anchors) over the real text, so the text itself only changes when an edit
 * is applied. A selection becomes a quote in one block: edits and comments
 * target exact quotes, not positions.
 */
import type { ArtifactRef } from "@substation-ai/core";
import type { ReactNode } from "react";
import { Proposals } from "./components.js";
import { useProposals } from "./hooks.js";

export interface TextBlock {
  id: string;
  text: string;
}

/** A place in a text artifact: an exact quote inside one block. */
export interface TextQuote {
  block: string;
  quote: string;
}

/** A pending edit: `find` (in `block`, or the first block that has it) becomes `replace`. */
export interface TextSuggestion {
  proposal: string;
  find: string;
  replace: string;
  block?: string;
}

/** What the reader selected: a quote, or why the selection cannot be one. */
export type TextSelection = { at: TextQuote; problem?: undefined } | { at: null; problem?: string };

/** The edits in a text-edit call's input: `{ edits: [{ find, replace, rationale? }] }` (as `propose_edit` from @substation-ai/kits takes), or one `{ find, replace }`. */
export function editsOf(input: unknown): { find: string; replace: string; rationale?: string }[] {
  const edits = (input as { edits?: unknown } | null)?.edits ?? [input];
  return Array.isArray(edits) ? edits.filter((e) => typeof e?.find === "string" && typeof e?.replace === "string") : [];
}

/** The agent's pending edits on `target` as suggestions for TextDocument: newest first, so where they overlap the latest shows. */
export function useTextSuggestions(target: ArtifactRef, tool = "propose_edit"): TextSuggestion[] {
  const { proposals } = useProposals(target);
  return proposals
    .filter((p) => p.status === "pending" && p.tool === tool)
    .reverse()
    .flatMap((p) => editsOf(p.input).map((e) => ({ proposal: p.id, find: e.find, replace: e.replace })));
}

/** The agent's text-edit proposals on `target`, each edit a tracked change with its rationale while pending, to accept or reject. */
export function EditProposals({ target, tool = "propose_edit", className }: { target: ArtifactRef; tool?: string; className?: string }) {
  return (
    <Proposals
      target={target}
      tool={tool}
      {...(className ? { className } : {})}
      render={(call) => editsOf(call.input).map((e, i) => <TextChange key={i} find={e.find} replace={e.replace} note={call.status === "pending" && e.rationale} />)}
    />
  );
}

/** One find/replace edit as a tracked change, e.g. to render a proposal. */
export function TextChange({ find, replace, note }: { find: string; replace: string; note?: ReactNode }) {
  return (
    <span data-substation="text-change">
      <del>{find}</del> <ins>{replace}</ins>
      {note && <span data-substation="note">{note}</span>}
    </span>
  );
}

type Range = { from: number; to: number; proposal?: string; replace?: string };

function find(blocks: readonly TextBlock[], text: string, block?: string): { block: string; from: number } | null {
  for (const b of blocks) {
    if (block && b.id !== block) continue;
    const i = text ? b.text.indexOf(text) : -1;
    if (i >= 0) return { block: b.id, from: i };
  }
  return null;
}

/** Splits a block at every mark boundary: each piece is highlighted, deleted by a suggestion, or plain; insertions follow their deletion. */
function renderBlock(text: string, highlights: Range[], edits: Range[]): ReactNode[] {
  const cuts = [...new Set([0, text.length, ...[...highlights, ...edits].flatMap((r) => [r.from, r.to])])].sort((a, b) => a - b);
  const out: ReactNode[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const [from, to] = [cuts[i]!, cuts[i + 1]!];
    let piece: ReactNode = text.slice(from, to);
    if (highlights.some((r) => r.from < to && from < r.to)) piece = <mark data-substation="highlight">{piece}</mark>;
    const edit = edits.find((r) => r.from < to && from < r.to);
    if (edit) piece = <del data-substation-proposal-mark={edit.proposal}>{piece}</del>;
    out.push(<span key={from}>{piece}</span>);
    for (const e of edits.filter((r) => r.to === to)) {
      out.push(<ins key={`${from}:${e.proposal}`} data-substation="inserted">{e.replace}</ins>);
    }
  }
  return out;
}

/** The selected text, lengthened word by word until it occurs once in its block, so the quote cannot match an earlier copy. */
function uniqueQuote(block: string, start: number, end: number): string {
  const once = () => block.indexOf(block.slice(start, end)) === block.lastIndexOf(block.slice(start, end));
  while (!once() && (start > 0 || end < block.length)) {
    if (end < block.length) end += /^\s*\S+/.exec(block.slice(end))?.[0].length ?? block.length - end;
    else start -= /\S+\s*$/.exec(block.slice(0, start))?.[0].length ?? start;
  }
  return block.slice(start, end);
}

/** Offset of a DOM point within a block's own text, not counting inserted suggestions. */
function offsetIn(block: Element, node: Node, offset: number): number {
  const range = document.createRange();
  range.setStart(block, 0);
  range.setEnd(node, offset);
  const part = range.cloneContents();
  part.querySelectorAll('[data-substation="inserted"]').forEach((e) => e.remove());
  return part.textContent?.length ?? 0;
}

function selectionIn(blocks: readonly TextBlock[]): TextSelection {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return { at: null };
  const range = sel.getRangeAt(0);
  const blockOf = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest("[data-substation-block]");
  const [first, last] = [blockOf(range.startContainer), blockOf(range.endContainer)];
  if (!first || first !== last) return { at: null, problem: "Select text within one block to comment on it." };
  const id = first.getAttribute("data-substation-block")!;
  const text = blocks.find((b) => b.id === id)?.text ?? "";
  let [start, end] = [offsetIn(first, range.startContainer, range.startOffset), offsetIn(first, range.endContainer, range.endOffset)];
  while (start < end && /\s/.test(text[start]!)) start++;
  while (end > start && /\s/.test(text[end - 1]!)) end--;
  return start < end ? { at: { block: id, quote: uniqueQuote(text, start, end) } } : { at: null };
}

/**
 * The blocks with `suggestions` (newest first: where two overlap, both show)
 * as tracked changes and `highlights` marked. `onSelect` gets the reader's
 * selection as a quote whenever it changes in the text.
 */
export function TextDocument({
  blocks,
  suggestions = [],
  highlights = [],
  onSelect,
  label,
  className,
}: {
  blocks: readonly TextBlock[];
  suggestions?: readonly TextSuggestion[];
  highlights?: readonly TextQuote[];
  onSelect?: (selection: TextSelection) => void;
  /** The accessible name, e.g. the title and how to comment. */
  label?: string;
  className?: string;
}) {
  const marks = new Map<string, { highlights: Range[]; edits: Range[] }>(blocks.map((b) => [b.id, { highlights: [], edits: [] }]));
  for (const h of highlights) {
    const at = find(blocks, h.quote, h.block);
    if (at) marks.get(at.block)!.highlights.push({ from: at.from, to: at.from + h.quote.length });
  }
  for (const s of suggestions) {
    const at = find(blocks, s.find, s.block);
    if (at) marks.get(at.block)!.edits.push({ from: at.from, to: at.from + s.find.length, proposal: s.proposal, replace: s.replace });
  }
  const select = onSelect && (() => onSelect(selectionIn(blocks)));
  return (
    <div data-substation="text-document" className={className} role="document" aria-label={label} onMouseUp={select} onKeyUp={select}>
      {blocks.map((b) => (
        <p key={b.id} data-substation-block={b.id}>
          {renderBlock(b.text, marks.get(b.id)!.highlights, marks.get(b.id)!.edits)}
        </p>
      ))}
    </div>
  );
}
