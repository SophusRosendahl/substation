/**
 * A short guided tour over the document: comment without the agent, tag the
 * agent, then ask it to act on the first comment. Each step points at the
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

interface Step {
  title: string;
  how: string;
  /** The passage to highlight; without one, the step points at the whole-document comment box. */
  at?: TextQuote;
  comment: string;
  done: (now: Counts, start: Counts) => boolean;
  waiting: string;
  after: string;
  demo: "select" | "type";
}

const STEPS: Step[] = [
  {
    title: "Comment without the agent",
    how: "Highlight “thirty (30) days” in §3, right-click it, choose Comment, and write:",
    at: { block: "s3", quote: "thirty (30) days" },
    comment: "Make this 45 days, our customers pay late.",
    done: (now, start) => now.plain > start.plain,
    waiting: "Waiting for your comment…",
    after: "Nothing happens, and that's the point: you didn't tag the agent, so it never sees this comment.",
    demo: "select",
  },
  {
    title: "Tag the agent",
    how: "Now highlight “two (2) times” in §7, right-click, choose Comment, and tag the agent:",
    at: { block: "s7", quote: "two (2) times" },
    comment: "@agent cap liability at one year's fees, here and in §12",
    done: (now, start) => now.agent > start.agent,
    waiting: "Send it, then watch the thread in the sidebar: you see the agent work live.",
    after: "The agent edited §7 and §12. Its edits are tracked changes: accept or reject them at the top of the sidebar.",
    demo: "select",
  },
  {
    title: "Ask the agent about the first comment",
    how: "Tagged, the agent can read the other comments too. In the box at the top of the sidebar, write:",
    comment: "@agent implement the first comment",
    done: (now, start) => now.agent > start.agent,
    waiting: "Send it, and the agent reads the other comments before it answers.",
    after: "It found your first comment and suggested 45 days in §3. That's the whole loop: people comment, and the agent works only when tagged.",
    demo: "type",
  },
];

/** Where the passage is on screen, for the pulsing ring (text the agent inserted is skipped). */
function rectOf(at: TextQuote): DOMRect | null {
  const block = document.querySelector(`[data-substation-block="${at.block}"]`);
  if (!block) return null;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('[data-substation="inserted"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  const text = nodes.map((n) => n.data).join("");
  const from = text.indexOf(at.quote);
  if (from < 0) return null;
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
  return range.getBoundingClientRect();
}

function useRect(at: TextQuote | undefined, fallback: string): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    let frame = 0;
    const tick = () => {
      setRect(at ? rectOf(at) : (document.querySelector(fallback)?.getBoundingClientRect() ?? null));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [at, fallback]);
  return rect;
}

function Demo({ kind }: { kind: Step["demo"] }) {
  return kind === "select" ? (
    <div className="guide-demo" aria-hidden>
      <span className="guide-line">Fees within <span className="guide-mark">thirty (30) days</span> of</span>
      <span className="guide-cursor" />
      <span className="guide-menu">💬 Comment</span>
    </div>
  ) : (
    <div className="guide-demo" aria-hidden>
      <span className="guide-typing">
        <b>@agent</b> implement the first comment
      </span>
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

  const current = step === null ? undefined : STEPS[step];
  useEffect(() => {
    if (current?.at) document.querySelector(`[data-substation-block="${current.at.block}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [current]);
  const rect = useRect(current?.at, '[data-guide="doc-comment"]');
  if (!current || step === null) return null;
  const done = current.done(counts, start);
  const last = step === STEPS.length - 1;

  return (
    <>
      {rect && !done && (
        <div className="guide-ring" style={{ left: rect.left - 6, top: rect.top - 4, width: rect.width + 12, height: rect.height + 8 }} aria-hidden />
      )}
      <div className="guide-card card" role="dialog" aria-label={`Guide, step ${step + 1} of ${STEPS.length}: ${current.title}`} data-testid="guide">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-amber-700">
            Step {step + 1} of {STEPS.length}
          </span>
          <button type="button" className="btn-ghost" onClick={() => go(null)} aria-label="Leave the guide" data-testid="guide-close">
            Skip guide <X />
          </button>
        </div>
        <h2 className="text-base font-semibold">{current.title}</h2>
        {done ? (
          <p className="flex gap-2 text-sm"><Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />{current.after}</p>
        ) : (
          <>
            <Demo kind={current.demo} />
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
            {STEPS.map((_, i) => <span key={i} className={`size-1.5 rounded-full ${i <= step ? "bg-amber-500" : "bg-border"}`} />)}
          </div>
          <div className="flex gap-2">
            {!done && <button type="button" className="btn-ghost h-8" onClick={() => go(last ? null : step + 1)}>Skip step</button>}
            {done && <button type="button" className="btn" onClick={() => go(last ? null : step + 1)} data-testid="guide-next">{last ? "Finish" : "Next"}</button>}
          </div>
        </div>
      </div>
    </>
  );
}
