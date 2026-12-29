import { useEffect, useState } from "react";
import { loadMessages, type Message, saveMessage } from "./data";

export function App() {
  // Holds the messages. The list is empty until they have loaded.
  const [messages, setMessages] = useState<Message[]>([]);

  // Gets the messages from the server, and shows them.
  const load = () => loadMessages().then(setMessages);
  useEffect(() => void load(), []);

  // Saves a message, and shows it.
  const post = (text: string) => saveMessage(text).then(load);

  return (
    <main>
      <h1>Team chat</h1>

      {/* The messages */}
      {messages.map((message, i) => (
        <p key={i}>
          <b>{message.author}</b> {message.text}
        </p>
      ))}

      {/* The form for a new message */}
      <form action={(form) => post(String(form.get("text")))}>
        <input name="text" placeholder="Write a message" autoComplete="off" required />
        <button>Send</button>
      </form>
    </main>
  );
}
