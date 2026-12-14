/** `@agent` shown in blue: in posted comments, and live while typing. */
import { useRef, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** The same rule as MENTION in lib/api.ts: `@agent` as a word of its own. */
const MENTIONS = /(^|\s)(@agent)\b/gi;

function highlight(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(MENTIONS)) {
    const start = m.index + m[1]!.length;
    out.push(text.slice(last, start), <span key={start} className="font-medium text-blue-600">{m[2]}</span>);
    last = start + m[2]!.length;
  }
  out.push(text.slice(last));
  return out;
}

export function MentionText({ text, className }: { text: string; className?: string }) {
  return <p className={className}>{highlight(text)}</p>;
}

/**
 * A textarea whose `@agent` turns blue as you type: the text is drawn by a
 * mirror behind a transparent textarea, which keeps the caret, selection,
 * placeholder and keyboard behaviour of a plain textarea.
 */
export function MentionTextarea({ className, value, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const mirror = useRef<HTMLDivElement>(null);
  const box = "w-full rounded-md border px-3 py-2 text-sm whitespace-pre-wrap wrap-anywhere";
  return (
    <div className={cn("relative rounded-md bg-card", className)}>
      <div ref={mirror} aria-hidden className={cn(box, "pointer-events-none absolute inset-0 overflow-hidden border-transparent text-foreground")}>
        {highlight(value)}
        {/* A trailing newline needs a character after it to take up a line. */}
        {value.endsWith("\n") && " "}
      </div>
      <textarea
        {...props}
        value={value}
        onScroll={(e) => mirror.current && (mirror.current.scrollTop = e.currentTarget.scrollTop)}
        className={cn(
          box,
          "relative block h-full min-h-[inherit] resize-y border-border bg-transparent text-transparent caret-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
        )}
      />
    </div>
  );
}
