/**
 * A short walkthrough: what the app is, then a few things to do. Each task rings the next thing to click and ticks
 * itself off when it is done. Leave it at any time; "Start the guide" brings it back.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { api, type Quote } from "./api";

const DONE_KEY = "quotes-guide-done";

interface Task {
  title: string;
  how: string;
  /** Text to write, with a button that copies it. */
  copy?: string;
  /** What to click next: the first of these selectors that is on the page is ringed. */
  at: string[];
  done: (quote: Quote | undefined) => boolean;
  after: string;
}

/** The tasks, after the introduction (step 1). */
const TASKS: Task[] = [
  {
    title: "Start a quote",
    how: "Mia turns 8, and her dad Jonas writes to you. Paste his message, then start the quote:",
    copy: "Hi, I'm Jonas Berg (jonas.berg@example.com). Mia turns 8 on 12 June and wants a taco truck, and churros. We'll be 25 kids and 10 grown-ups. Can you do us a good price?",
    at: ["[data-guide=start]:not(:disabled)", "[data-guide=request]"],
    done: (quote) => quote?.steps[0]?.status === "review" || quote?.steps[0]?.status === "approved",
    after: "Each field says where it came from. Jonas gave no place and no allergies, so the agent left them empty and asked. It does not guess.",
  },
  {
    title: "Answer the agent",
    how: "The agent asked you something. Just answer:",
    copy: "It's in our garden, Elm Road 4, and Mia's cousin can't have nuts",
    at: ["[data-guide=comment]"],
    done: (quote) => !!quote?.steps[0]?.fields.allergies?.value && quote.steps[0].status !== "agent",
    after: "The agent added the place and the allergy, and kept the rest.",
  },
  {
    title: "Approve the party",
    how: "You are happy with it, so approve. The agent then picks a truck and a menu.",
    at: ["[data-guide=approve]"],
    done: (quote) => quote?.steps[1]?.status === "review" || quote?.steps[1]?.status === "approved",
    after: "Tacos and churros, and nothing with nuts. A rule in the app refuses anything a guest is allergic to, whatever the model tries.",
  },
  {
    title: "Get the quote",
    how: "Approve the menu, and the agent makes the PDF and drafts the email.",
    at: ["[data-guide=approve]"],
    done: (quote) => quote?.steps[2]?.status === "review" || quote?.steps[2]?.status === "approved",
    after: "The PDF and the email are ready for your last check. Nothing is sent: that is up to you.",
  },
];

/** Where the first of `selectors` on the page is, followed every frame as the page moves. */
function useRect(selectors: string[]): DOMRect | undefined {
  const [rect, setRect] = useState<DOMRect>();
  const wanted = selectors.join("\n");
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const found = wanted ? wanted.split("\n").map((s) => document.querySelector(s)).find(Boolean) : undefined;
      setRect(found?.getBoundingClientRect());
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [wanted]);
  return rect;
}

export function Guide({ quoteId }: { quoteId: string | undefined }) {
  const [step, setStep] = useState<number | null>(() => (localStorage.getItem(DONE_KEY) ? null : 0));
  const [copied, setCopied] = useState(false);
  // The quote on the page: the same query as QuotePage, which keeps it fresh.
  const quote = useQuery({ queryKey: ["quote", quoteId], queryFn: () => api.quote(quoteId!), enabled: !!quoteId });
  const task = step ? TASKS[step - 1] : undefined;
  const done = !!task && task.done(quoteId ? quote.data : undefined);
  const rect = useRect(task && !done ? task.at : []);
  const go = (next: number | null) => {
    setStep(next);
    setCopied(false);
    if (next === null) localStorage.setItem(DONE_KEY, "1");
  };

  if (step === null) return <button type="button" className="guide-link" onClick={() => go(0)}>Start the guide</button>;
  const last = step === TASKS.length;
  const title = task?.title ?? "Welcome to Crumb & Co.";
  return (
    <>
      {/* On the body, so that it lies over everything on the page. */}
      {rect && createPortal(<div className="guide-ring" style={{ left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8 }} aria-hidden />, document.body)}
      <section className="guide" aria-label={`Guide, step ${step + 1} of ${TASKS.length + 1}: ${title}`} data-testid="guide">
        <div className="guide-row">
          <b className="guide-step">Step {step + 1} of {TASKS.length + 1}</b>
          <button type="button" className="guide-link" onClick={() => go(null)}>Skip guide</button>
        </div>
        <h2>{title}</h2>
        {!task ? (
          <>
            <p>Crumb & Co. rents out food trucks for parties, and writes its quotes with an AI agent. You take the bookings.</p>
            <p>The agent works in three steps: the party, the truck and menu, the quote. After each one it stops, and nothing goes on until you approve.</p>
          </>
        ) : done ? (
          <p>✓ {task.after}</p>
        ) : (
          <>
            <p>{task.how}</p>
            {task.copy && (
              <div className="guide-copy">
                <span>{task.copy}</span>
                <button type="button" className="guide-link" onClick={() => void navigator.clipboard?.writeText(task.copy!).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>
              </div>
            )}
          </>
        )}
        <div className="guide-row">
          <span className="guide-dots" aria-hidden>{[null, ...TASKS].map((_, i) => <i key={i} data-on={i <= step} />)}</span>
          {task && !done ? (
            <button type="button" className="guide-link" onClick={() => go(last ? null : step + 1)}>Skip step</button>
          ) : (
            <button type="button" className="btn" onClick={() => go(last ? null : step + 1)} data-testid="guide-next">{!task ? "Start" : last ? "Finish" : "Next"}</button>
          )}
        </div>
      </section>
    </>
  );
}
