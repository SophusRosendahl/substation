import { useEffect, useRef, useState } from "react";
import type { Message } from "./api";

/** Requests the scripted agent follows; a real model takes anything. */
const EXAMPLES = ["Maria is out Thursday, cover her shift", "Find someone to swap Jonas's Tuesday evening", "Give Saturday evening to Lena"];

/** The manager's chat with the agent: bubbles, what the agent is doing now, and a box to write in. */
export function Chat({ messages, working, onSend }: { messages: Message[]; working?: string; onSend: (body: string) => Promise<unknown> }) {
  const [draft, setDraft] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, working]);
  const send = (body: string) => {
    if (!body.trim()) return;
    void onSend(body.trim());
    setDraft("");
  };
  return (
    <div className="chat">
      <header>
        <span className="avatar">⚡</span>
        <div>
          <b>Agent</b>
          <small>{working ? "working…" : "keeps the schedule"}</small>
        </div>
      </header>
      <div className="log" aria-live="polite">
        {messages.length === 0 && (
          <div className="hello">
            <p>Tell me what changed, and I'll fix the week.</p>
            {EXAMPLES.map((e) => (
              <button key={e} className="example" onClick={() => send(e)}>
                {e}
              </button>
            ))}
          </div>
        )}
        {messages.map((m) => (
          <p key={m.id} className={m.author === "Agent" ? "bubble agent" : "bubble mine"}>
            {m.body}
          </p>
        ))}
        {working && (
          <p className="bubble agent typing" role="status">
            <span className="dots" aria-hidden>
              <i />
              <i />
              <i />
            </span>
            {working}
          </p>
        )}
        <div ref={end} />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <input aria-label="Message the agent" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Maria is out Thursday…" />
        <button disabled={!draft.trim()} aria-label="Send">
          ↑
        </button>
      </form>
    </div>
  );
}
