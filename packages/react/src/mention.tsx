/**
 * Tagging the agent in the app's own text: `@agent` stands out in posted text
 * and while typing. The rule is `mentionsAgent` from `@agentos/core`, the one
 * the app's server uses when it records the change.
 */
import { mentionsAgent, type ArtifactRef } from "@agentos/core";
import { useRef, type KeyboardEvent, type ReactNode, type TextareaHTMLAttributes } from "react";
import { AgentStatus } from "./components.js";

const MENTIONS = /(^|\s)(@agent)\b/gi;

function highlight(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(MENTIONS)) {
    const start = m.index + m[1]!.length;
    out.push(text.slice(last, start), <span key={start} data-agentos="mention">{m[2]}</span>);
    last = start + m[2]!.length;
  }
  out.push(text.slice(last));
  return out;
}

/** Ctrl+Enter (Cmd+Enter on a Mac) sends the form; Enter alone adds a line. */
export function submitOnModEnter(e: KeyboardEvent<HTMLTextAreaElement>) {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

/** Posted text with `@agent` marked. With `about` (the artifact the text was posted as, e.g. `comment:<id>`), the agent's status follows when the text tags it. */
export function MentionText({ text, about, className }: { text: string; about?: ArtifactRef; className?: string }) {
  return (
    <>
      <p data-agentos="mention-text" className={className}>
        {highlight(text)}
      </p>
      {about && mentionsAgent(text) && <AgentStatus about={about} />}
    </>
  );
}

/**
 * A textarea in which `@agent` is marked as you type, and Ctrl+Enter sends
 * its form. The text is drawn by a mirror behind a transparent textarea, so
 * the caret, selection and keyboard behave as in a plain one. `className`
 * goes on the wrapper; the other props on the textarea.
 */
export function MentionTextarea({ className, value, onKeyDown, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const mirror = useRef<HTMLDivElement>(null);
  return (
    <div data-agentos="mention-input" className={className}>
      <div ref={mirror} aria-hidden data-agentos="mention-mirror">
        {highlight(value)}
        {/* A trailing newline needs a character after it to take up a line. */}
        {value.endsWith("\n") && " "}
      </div>
      <textarea
        {...props}
        value={value}
        onKeyDown={(e) => (onKeyDown?.(e), submitOnModEnter(e))}
        onScroll={(e) => mirror.current && (mirror.current.scrollTop = e.currentTarget.scrollTop)}
      />
    </div>
  );
}
