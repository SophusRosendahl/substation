import { useEffect, useState } from "react";
import { type Contract, loadContract, saveComment } from "./data";

export function App() {
  // Holds the contract. It is empty until it has loaded.
  const [contract, setContract] = useState<Contract>();

  // Gets the contract from the server, and shows it.
  const load = () => loadContract().then(setContract);
  useEffect(() => void load(), []);

  // Saves a comment, and gets the contract again.
  const comment = (text: string) => saveComment(text).then(load);

  if (!contract) return null;
  return (
    <main>
      {/* On the left: the contract */}
      <article>
        <h1>{contract.title}</h1>
        {contract.sections.map((section) => (
          <p key={section.id}>{section.text}</p>
        ))}
      </article>

      {/* On the right: the comment pane */}
      <aside>
        <form action={(form) => comment(String(form.get("text")))}>
          <textarea name="text" placeholder="Write a comment" required />
          <button>Comment</button>
        </form>
        {contract.comments.map((comment, i) => (
          <p key={i}>
            <b>{comment.author}</b> {comment.text}
          </p>
        ))}
      </aside>
    </main>
  );
}
