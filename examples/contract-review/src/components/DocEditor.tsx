/**
 * The document, rendered with Tiptap. Pending propose_edit proposals and
 * comment anchors are ProseMirror decorations over the real text, so the
 * document itself only changes when a proposal is accepted.
 */
import { Extension } from "@tiptap/core";
import Paragraph from "@tiptap/extension-paragraph";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useRef } from "react";
import type { Doc } from "@/lib/api";

export interface Suggestion { proposalId: string; find: string; replace: string }
export interface Anchor { blockId: string; text: string }

interface Marks { suggestions: Suggestion[]; anchors: Anchor[] }
const key = new PluginKey<Marks>("agentos-marks");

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
        props: {
          decorations(state) {
            const { suggestions, anchors } = key.getState(state)!;
            const decos: Decoration[] = [];
            for (const a of anchors) {
              const r = locate(state.doc, a.text, a.blockId);
              if (r) decos.push(Decoration.inline(r.from, r.to, { class: "comment-anchor" }));
            }
            for (const s of suggestions) {
              const r = locate(state.doc, s.find);
              if (!r) continue;
              decos.push(Decoration.inline(r.from, r.to, { class: "tc-del", "data-proposal": s.proposalId }));
              decos.push(
                Decoration.widget(r.to, () => {
                  const ins = document.createElement("span");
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

export function DocEditor({
  doc,
  suggestions,
  anchors,
  onSelect,
}: {
  doc: Doc;
  suggestions: Suggestion[];
  anchors: Anchor[];
  onSelect: (anchor: Anchor | null) => void;
}) {
  const editor = useEditor({
    extensions: [StarterKit.configure({ paragraph: false }), BlockParagraph, Marks],
    content: toContent(doc),
    editable: false,
    immediatelyRender: true,
  });
  const wrapper = useRef<HTMLDivElement>(null);

  useEffect(() => {
    editor?.commands.setContent(toContent(doc), { emitUpdate: false });
  }, [editor, doc]);

  useEffect(() => {
    if (!editor) return;
    editor.view.dispatch(editor.state.tr.setMeta(key, { suggestions, anchors }));
  }, [editor, suggestions, anchors]);

  // Read the browser selection: the editor is read-only, so ProseMirror does not track it.
  function handleMouseUp() {
    if (!editor) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.anchorNode || !sel.focusNode) return onSelect(null);
    try {
      const a = editor.view.posAtDOM(sel.anchorNode, sel.anchorOffset);
      const b = editor.view.posAtDOM(sel.focusNode, sel.focusOffset);
      const [from, to] = a < b ? [a, b] : [b, a];
      const $from = editor.state.doc.resolve(from);
      const $to = editor.state.doc.resolve(to);
      if ($from.parent !== $to.parent || !$from.parent.attrs.blockId) return onSelect(null);
      const text = editor.state.doc.textBetween(from, to).trim();
      onSelect(text ? { blockId: $from.parent.attrs.blockId as string, text } : null);
    } catch {
      onSelect(null);
    }
  }

  return (
    <div ref={wrapper} className="doc" onMouseUp={handleMouseUp}>
      <EditorContent editor={editor} />
    </div>
  );
}
