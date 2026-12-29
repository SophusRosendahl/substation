import { Questions, RunSteps, useAgentic, useRunStatus } from "@substation-ai/react";
import { useEffect, useState } from "react";
import { loadMessages, type Message, saveMessage } from "./data";
import "@substation-ai/react/styles.css";

export function App() {
  // Holds the messages. The list is empty until they have loaded.
  const [messages, setMessages] = useState<Message[]>([]);

  // Gets the messages from the server, and shows them.
  const load = () => loadMessages().then(setMessages);
  useEffect(() => void load(), []);

  // Connects the page to Substation's event log.
  const { posted, active } = useAgentic("chat:team", { posted: saveMessage }, { onChange: load });

  // Everything the agent did in this chat.
  const { runs } = useRunStatus("chat:team");

  return (
    <>
      <main>
        <h1>Team chat</h1>

        {/* The messages */}
        {messages.map((message, i) => (
          <p key={i}>
            <b>{message.author}</b> {message.text}
          </p>
        ))}

        {/* The agent's questions */}
        {active && <p>The agent is working…</p>}
        <Questions target="chat:team" />

        {/* The form for a new message */}
        <form action={(form) => posted(String(form.get("text")))}>
          <input name="text" placeholder="Write a message" autoComplete="off" required />
          <button>Send</button>
        </form>
      </main>

      {/* Under the hood */}
      <section>
        {runs.map((run) => (
          <RunSteps key={run.id} runId={run.id} />
        ))}
      </section>
    </>
  );
}
