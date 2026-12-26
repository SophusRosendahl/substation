/** Right-click on highlighted text: a small menu with Comment, then the comment box right there. */
import type { TextQuote } from "@substation-ai/react";
import { MessageSquarePlus } from "lucide-react";
import { useEffect, useRef } from "react";
import { CommentForm } from "@/components/Comments";

export type MenuState = { x: number; y: number; at: TextQuote; composing: boolean } | null;

export function CommentMenu({ docId, menu, onChange }: { docId: string; menu: MenuState; onChange: (menu: MenuState) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    // A click elsewhere closes the menu (not the comment box: the reader may click around while writing).
    const close = (e: MouseEvent) => !menu.composing && !box.current?.contains(e.target as Node) && onChange(null);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onChange(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => (window.removeEventListener("mousedown", close), window.removeEventListener("keydown", esc));
  }, [menu, onChange]);
  if (!menu) return null;

  // Keep the box on screen.
  const width = menu.composing ? 340 : 180;
  const left = Math.min(menu.x, window.innerWidth - width - 12);
  const top = Math.min(menu.y, window.innerHeight - (menu.composing ? 220 : 60));
  return (
    <div ref={box} className="card fixed z-40 p-1.5 shadow-lg" style={{ left, top, width }} data-testid={menu.composing ? "comment-box" : "comment-menu"}>
      {menu.composing ? (
        <div className="flex flex-col gap-2 p-1.5">
          <p className="line-clamp-2 border-l-2 border-amber-300 pl-2 text-xs text-muted-foreground">“{menu.at.quote}”</p>
          <CommentForm docId={docId} at={menu.at} autoFocus onPosted={() => onChange(null)} onCancel={() => onChange(null)} />
        </div>
      ) : (
        <button type="button" className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm hover:bg-muted" onClick={() => onChange({ ...menu, composing: true })} data-testid="menu-comment">
          <MessageSquarePlus className="size-4" /> Comment
        </button>
      )}
    </div>
  );
}
