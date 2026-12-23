import { useState } from "react";
import type { Message } from "./api";

/** A list of messages with a box to add one: the chat, and a shift's notes. */
export function Messages({ messages, placeholder, onSend }: { messages: Message[]; placeholder: string; onSend: (body: string) => Promise<unknown> | void }) {
  const [draft, setDraft] = useState("");
  return (
    <>
      {messages.map((m) => (
        <p key={m.id}>
          <b>{m.author}</b> {m.body}
        </p>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          void onSend(draft);
          setDraft("");
        }}
      >
        <textarea aria-label={placeholder} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} />
        <button>Send</button>
      </form>
    </>
  );
}
