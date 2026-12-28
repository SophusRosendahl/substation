/**
 * A short guided tour over the document: what the app is, then comment without the agent, tag the
 * agent, then ask it to act on the first comment. Each task points at the
 * passage to highlight and ticks itself off when the comment (or the agent's
 * reply) arrives. Leave it at any time; the Guide button in the sidebar starts
 * it again.
 */
import { mentionsAgent, type TextQuote } from "@substation-ai/react";
import { Check, Copy, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import type { Comment } from "@/lib/api";

const DONE_KEY = "documents-guide-done";
const RESTART = "documents-guide:restart";

/** Starts the guide again from the first step (the sidebar's Guide button). */
export const restartGuide = () => window.dispatchEvent(new Event(RESTART));

type Counts = { plain: number; agent: number };
const countsOf = (comments: Comment[]): Counts => ({
  plain: comments.filter((c) => c.authorId !== "agent" && !mentionsAgent(c.body)).length,
  agent: comments.filter((c) => c.authorId === "agent").length,
});

interface Task {
  title: string;
  how: string;
  /** The passage to highlight; without one, the step points at the whole-document comment box. */
  at?: TextQuote;
  comment: string;
  done: (now: Counts, start: Counts) => boolean;
  waiting: string;
  after: string;
}

/** The tasks, after the introduction (step 1). */
const TASKS: Task[] = [
  {
    title: "Comment without the agent",
    how: "Highlight “thirty (30) days” in §3, right-click it, choose Comment, and write:",
    at: { block: "s3", quote: "thirty (30) days" },
    comment: "Make this 45 days, our customers pay late.",
    done: (now, start) => now.plain > start.plain,
    waiting: "Waiting for your comment…",
    after: "Nothing happens, and that's the point: you didn't tag the agent, so it never sees this comment.",
  },
  {
    title: "Tag the agent",
    how: "Now highlight “two (2) times” in §7, right-click, choose Comment, and tag the agent:",
    at: { block: "s7", quote: "two (2) times" },
    comment: "@agent cap liability at one year's fees, here and in §12",
    done: (now, start) => now.agent > start.agent,
    waiting: "Send it, then watch the thread in the sidebar: you see the agent work live.",
    after: "The agent edited §7 and §12. Its edits are tracked changes: nothing is final until you accept them at the top of the sidebar.",
  },
  {
    title: "Ask the agent about the first comment",
    how: "Tagged, the agent can read the other comments too. In the box at the top of the sidebar, write:",
    comment: "@agent implement the first comment",
    done: (now, start) => now.agent > start.agent,
    waiting: "Send it, and the agent reads the other comments before it answers.",
    after: "It found your first comment and suggested 45 days in §3. That's the whole loop: people comment, and the agent works only when tagged.",
  },
];

/** Where the passage is on screen, for the pulsing ring (text the agent inserted is skipped). */
function rectsOf(at: TextQuote): DOMRect[] {
  const block = document.querySelector(`[data-substation-block="${at.block}"]`);
  if (!block) return [];
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('[data-substation="inserted"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  const text = nodes.map((n) => n.data).join("");
  const from = text.indexOf(at.quote);
  if (from < 0) return [];
  const to = from + at.quote.length;
  const range = document.createRange();
  let seen = 0;
  for (const n of nodes) {
    const end = seen + n.data.length;
    if (from >= seen && from <= end) range.setStart(n, from - seen);
    if (to >= seen && to <= end) {
      range.setEnd(n, to - seen);
      break;
    }
    seen = end;
  }
  // One per line: a passage can wrap.
  return [...range.getClientRects()].filter((r) => r.width > 1);
}

function useRects(at: TextQuote | undefined, fallback: string): DOMRect[] {
  const [rects, setRects] = useState<DOMRect[]>([]);
  useLayoutEffect(() => {
    let frame = 0;
    const tick = () => {
      const box = at ? undefined : document.querySelector(fallback)?.getBoundingClientRect();
      setRects(at ? rectsOf(at) : box ? [box] : []);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [at, fallback]);
  return rects;
}

/** How to comment on a passage, animated. */
function Demo() {
  return (
    <div className="guide-demo" aria-hidden>
      <span className="guide-line">Fees within <span className="guide-mark">thirty (30) days</span> of</span>
      <span className="guide-cursor" />
      <span className="guide-menu">💬 Comment</span>
    </div>
  );
}

export function Guide({ comments }: { comments: Comment[] }) {
  const [step, setStep] = useState<number | null>(() => (localStorage.getItem(DONE_KEY) ? null : 0));
  const [start, setStart] = useState<Counts>(() => countsOf(comments));
  const [copied, setCopied] = useState(false);
  const counts = countsOf(comments);

  const go = useCallback((next: number | null) => {
    setStep(next);
    setCopied(false);
    if (next === null) localStorage.setItem(DONE_KEY, "1");
  }, []);
  // Each step counts from when it starts.
  useEffect(() => setStart(countsOf(comments)), [step]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const restart = () => (localStorage.removeItem(DONE_KEY), go(0));
    window.addEventListener(RESTART, restart);
    return () => window.removeEventListener(RESTART, restart);
  }, [go]);

  const current = step ? TASKS[step - 1] : undefined;
  useEffect(() => {
    if (current?.at) document.querySelector(`[data-substation-block="${current.at.block}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [current]);
  const rects = useRects(current?.at, '[data-guide="doc-comment"]');
  if (step === null) return null;
  const done = current?.done(counts, start) ?? false;
  const last = step === TASKS.length;
  const title = current?.title ?? "Welcome to Documents";

  return (
    <>
      {current && !done && rects.map((rect, i) => (
        <div key={i} className="guide-ring" style={{ left: rect.left - 6, top: rect.top - 4, width: rect.width + 12, height: rect.height + 8 }} aria-hidden />
      ))}
      <div className="guide-card card" role="dialog" aria-label={`Guide, step ${step + 1} of ${TASKS.length + 1}: ${title}`} data-testid="guide">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-amber-700">
            Step {step + 1} of {TASKS.length + 1}
          </span>
          <button type="button" className="btn-ghost" onClick={() => go(null)} aria-label="Leave the guide" data-testid="guide-close">
            Skip guide <X />
          </button>
        </div>
        <h2 className="text-base font-semibold">{title}</h2>
        {!current ? (
          <div className="flex flex-col gap-2 text-sm text-muted-foreground">
            <p>A contract that people and an AI agent edit together. You are Sam from Legal, reviewing it before it is signed.</p>
            <p>Comment on the text as you would in any document. Tag <b className="font-medium text-foreground">@agent</b> in a comment and the agent does what it asks.</p>
            <p>The agent only suggests: every change it makes needs your approval.</p>
          </div>
        ) : done ? (
          <p className="flex gap-2 text-sm"><Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />{current.after}</p>
        ) : (
          <>
            {step === 1 && <Demo />}
            <p className="text-sm text-muted-foreground">{current.how}</p>
            <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 font-mono text-[13px]">
              <span className="flex-1">{current.comment}</span>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void navigator.clipboard?.writeText(current.comment).then(() => setCopied(true))}
                aria-label="Copy the comment"
              >
                {copied ? <Check /> : <Copy />}
              </button>
            </div>
            <p className="text-xs text-muted-foreground">{current.waiting}</p>
          </>
        )}
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1.5" aria-hidden>
            {[null, ...TASKS].map((_, i) => <span key={i} className={`size-1.5 rounded-full ${i <= step ? "bg-amber-500" : "bg-border"}`} />)}
          </div>
          <div className="flex gap-2">
            {current && !done && <button type="button" className="btn-ghost h-8" onClick={() => go(last ? null : step + 1)}>Skip step</button>}
            {(!current || done) && <button type="button" className="btn" onClick={() => go(last ? null : step + 1)} data-testid="guide-next">{!current ? "Start" : last ? "Finish" : "Next"}</button>}
          </div>
        </div>
      </div>
    </>
  );
}
