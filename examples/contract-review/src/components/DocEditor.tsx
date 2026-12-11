/**
 * The document, rendered with Tiptap. Pending propose_edit proposals and
 * comment anchors are ProseMirror decorations over the real text, so the
 * document itself only changes when a proposal is accepted.
 *
 * Commenter view: the text is focusable and has a caret, so keyboard users
 * can select with Shift+arrow keys, but every edit is blocked.
 */
import { Extension } from "@tiptap/core";
import Paragraph from "@tiptap/extension-paragraph";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useRef } from "react";
import type { Doc } from "@/lib/api";

export interface Suggestion { proposalId: string; find: string; replace: string }
export interface Anchor { blockId: string; text: string }
/** What the reader selected: an anchor to comment on, or why the selection cannot be one. */
export type Selection = { anchor: Anchor; problem?: undefined } | { anchor: null; problem?: string };

interface Marks { suggestions: Suggestion[]; anchors: Anchor[] }
const key = new PluginKey<Marks>("agentos-marks");
/** Meta on our own transactions that load the document: the only ones allowed to change it. */
const LOAD = "agentos-load";

const BlockParagraph = Paragraph.extend({
  addAttributes() {
    return {
      blockId: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-block-id"),
        renderHTML: (attrs) => ({ "data-block-id": attrs.blockId }),
      },
    };
  },
});

/** Finds `text` inside one paragraph (optionally a given block) and returns its document range. */
function locate(doc: PMNode, text: string, blockId?: string): { from: number; to: number } | null {
  let hit: { from: number; to: number } | null = null;
  doc.forEach((node, offset) => {
    if (hit || node.type.name !== "paragraph") return;
    if (blockId && node.attrs.blockId !== blockId) return;
    const i = node.textContent.indexOf(text);
    if (i >= 0) hit = { from: offset + 1 + i, to: offset + 1 + i + text.length };
  });
  return hit;
}

const Marks = Extension.create({
  name: "agentosMarks",
  addProseMirrorPlugins() {
    return [
      new Plugin<Marks>({
        key,
        state: {
          init: () => ({ suggestions: [], anchors: [] }),
          apply: (tr, value) => tr.getMeta(key) ?? value,
        },
        filterTransaction: (tr) => !tr.docChanged || tr.getMeta(LOAD) === true,
        props: {
          decorations(state) {
            const { suggestions, anchors } = key.getState(state)!;
            const decos: Decoration[] = [];
            for (const a of anchors) {
              const r = locate(state.doc, a.text, a.blockId);
              if (r) decos.push(Decoration.inline(r.from, r.to, { class: "comment-anchor" }));
            }
            // Suggestions come newest first; one that overlaps text already marked is left out of the
            // document (its card still lists it), so the same insertion never shows twice.
            const marked: { from: number; to: number }[] = [];
            for (const s of suggestions) {
              const r = locate(state.doc, s.find);
              if (!r || marked.some((m) => r.from < m.to && m.from < r.to)) continue;
              marked.push(r);
              decos.push(Decoration.inline(r.from, r.to, { nodeName: "del", class: "tc-del", "data-proposal": s.proposalId }));
              decos.push(
                Decoration.widget(r.to, () => {
                  const ins = document.createElement("ins");
                  ins.className = "tc-ins";
                  ins.textContent = s.replace;
                  return ins;
                }, { side: 1, key: `${s.proposalId}:${s.find}` }),
              );
            }
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

function toContent(doc: Doc) {
  return {
    type: "doc",
    content: doc.blocks.map((b) => ({
      type: "paragraph",
      attrs: { blockId: b.id },
      content: b.text ? [{ type: "text", text: b.text }] : [],
    })),
  };
}

/**
 * The selected text, lengthened word by word until it occurs once in its
 * block. The comment stores a quote, not a position, so a repeated phrase
 * would otherwise anchor to its first copy.
 */
function uniqueQuote(block: string, start: number, end: number): string {
  const once = () => block.indexOf(block.slice(start, end)) === block.lastIndexOf(block.slice(start, end));
  while (!once() && (start > 0 || end < block.length)) {
    if (end < block.length) end += /^\s*\S+/.exec(block.slice(end))?.[0].length ?? block.length - end;
    else start -= /\S+\s*$/.exec(block.slice(0, start))?.[0].length ?? start;
  }
  return block.slice(start, end);
}

/** A position as section and offset, which survives reloading the document. */
type Point = { blockId: unknown; offset: number };
function toPoint(doc: PMNode, pos: number): Point {
  const $pos = doc.resolve(pos);
  return { blockId: $pos.parent.attrs.blockId, offset: $pos.parentOffset };
}
function toPos(doc: PMNode, { blockId, offset }: Point): number {
  let pos = 1;
  doc.forEach((node, at) => {
    if (node.attrs.blockId === blockId) pos = at + 1 + Math.min(offset, node.content.size);
  });
  return pos;
}

function selectionOf(state: EditorState): Selection {
  const { from, to, empty } = state.selection;
  if (empty) return { anchor: null };
  const $from = state.doc.resolve(from);
  const $to = state.doc.resolve(to);
  if ($from.parent !== $to.parent || !$from.parent.attrs.blockId) {
    return { anchor: null, problem: "Select text within one section to comment on it." };
  }
  const block = $from.parent.textContent;
  const raw = block.slice($from.parentOffset, $to.parentOffset);
  const start = $from.parentOffset + (raw.length - raw.trimStart().length);
  const end = $to.parentOffset - (raw.length - raw.trimEnd().length);
  if (start >= end) return { anchor: null };
  return { anchor: { blockId: $from.parent.attrs.blockId as string, text: uniqueQuote(block, start, end) } };
}

export function DocEditor({
  doc,
  suggestions,
  anchors,
  onSelect,
}: {
  doc: Doc;
  /** Pending edits, newest first. */
  suggestions: Suggestion[];
  anchors: Anchor[];
  onSelect: (selection: Selection) => void;
}) {
  const select = useRef(onSelect);
  select.current = onSelect;
  const editor = useEditor({
    extensions: [StarterKit.configure({ paragraph: false }), BlockParagraph, Marks],
    content: toContent(doc),
    immediatelyRender: true,
    editorProps: {
      attributes: {
        "aria-readonly": "true",
        "aria-label": `${doc.title}. Select text with Shift and the arrow keys, then comment on it in the sidebar.`,
        spellcheck: "false",
        inputmode: "none",
      },
      // Typing, deleting, cutting, pasting and dropping change nothing; filterTransaction catches the rest.
      handleDOMEvents: { beforeinput: (_view, event) => (event.preventDefault(), true) },
      handlePaste: () => true,
      handleDrop: () => true,
    },
    // A reload of the document (e.g. after an accepted edit) keeps the reader's pick, so a draft comment survives it.
    onSelectionUpdate: ({ editor, transaction }) => transaction.getMeta(LOAD) || select.current(selectionOf(editor.state)),
  });

  useEffect(() => {
    if (!editor) return;
    // The caret starts at the top, where keyboard users begin reading. When the document reloads (e.g. after
    // an accepted edit), it stays at the same offset in its section, wherever other sections' edits moved it.
    const { from, to } = editor.state.selection;
    const [start, end] = [toPoint(editor.state.doc, from), toPoint(editor.state.doc, to)];
    editor
      .chain()
      .setMeta(LOAD, true)
      .setContent(toContent(doc), { emitUpdate: false })
      .command(({ tr }) => !!tr.setSelection(TextSelection.create(tr.doc, toPos(tr.doc, start), toPos(tr.doc, end))))
      .run();
  }, [editor, doc]);

  useEffect(() => {
    if (!editor) return;
    editor.view.dispatch(editor.state.tr.setMeta(key, { suggestions, anchors }));
  }, [editor, suggestions, anchors]);

  return (
    <div className="doc">
      <EditorContent editor={editor} />
    </div>
  );
}
