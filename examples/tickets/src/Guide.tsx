/**
 * A short walkthrough: what the app is, then a few things to do. Each task rings the next thing to click and ticks
 * itself off when it is done. Leave it at any time; "Start the guide" brings it back.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, useLoad, type Ticket } from "./api";

const DONE_KEY = "tickets-guide-done";

interface Task {
  title: string;
  how: string;
  /** Text to write, with a button that copies it. */
  copy?: string;
  /** What to click next: the first of these selectors that is on the page is ringed. */
  at: string[];
  done: (tickets: Ticket[], view: string) => boolean;
  after: string;
}

/** The tasks, after the introduction (step 1). */
const TASKS: Task[] = [
  {
    title: "Give the agent a ticket",
    how: "Open “Summarise the customer feedback” and change its owner to Agent. Then watch the ticket: you see the agent work live.",
    at: ['.panel[data-ticket="t_1"] [data-testid="owner"]', '.card[data-ticket="t_1"]', 'nav [data-page="tickets"]'],
    done: (tickets) => tickets.some((t) => t.id === "t_1" && t.owner === "Agent" && t.status === "done"),
    after: "It read the feedback, wrote a summary, left a comment and moved the ticket to Done. Nobody had to approve that: the ticket was the agent's.",
  },
  {
    title: "Read what it wrote",
    how: "The summary is a file, listed on the ticket. Click it to open it.",
    at: ['[data-testid="ticket-file"]', '.card[data-ticket="t_1"]', 'nav [data-page="files"]'],
    done: (_, view) => view === "files",
    after: "All of the agent's files are here: feedback.md is what it read, summary.md is what it wrote. On your machine they are in examples/tickets/data/files.",
  },
  {
    title: "Ask for something it may not do alone",
    how: "Back on the board, open “Write the release notes for v2.4”, which is Alex's, and comment the text below. When the agent has answered, click Accept.",
    copy: "@agent close this",
    at: ['.panel[data-ticket="t_2"] [data-substation="proposal"][data-status="pending"]', '.panel[data-ticket="t_2"] form', '.card[data-ticket="t_2"]', 'nav [data-page="tickets"]'],
    done: (tickets) => tickets.some((t) => t.id === "t_2" && t.status === "done"),
    after: "Not the agent's ticket, so it could only suggest. The ticket moved when you accepted. That rule is code in the app, and it holds whatever the model tries.",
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

export function Guide({ view }: { view: "tickets" | "files" }) {
  const [step, setStep] = useState<number | null>(() => (localStorage.getItem(DONE_KEY) ? null : 0));
  const [copied, setCopied] = useState(false);
  const [tickets] = useLoad(api.tickets);
  const task = step ? TASKS[step - 1] : undefined;
  const done = !!task && task.done(tickets ?? [], view);
  const rect = useRect(task && !done ? task.at : []);
  const go = (next: number | null) => {
    setStep(next);
    setCopied(false);
    if (next === null) localStorage.setItem(DONE_KEY, "1");
  };

  if (step === null) return <button type="button" className="guide-link" onClick={() => go(0)}>Start the guide</button>;
  const last = step === TASKS.length;
  const title = task?.title ?? "Welcome to Tickets";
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
            <p>A small ticket board where an AI agent is one of the team. You are Sam, and you work with Alex and the agent.</p>
            <p>Give the agent a ticket and it does the work. It moves its own tickets by itself; moving yours or Alex's needs your approval.</p>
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
            <button type="button" className="guide-next" onClick={() => go(last ? null : step + 1)} data-testid="guide-next">{!task ? "Start" : last ? "Finish" : "Next"}</button>
          )}
        </div>
      </section>
    </>
  );
}
