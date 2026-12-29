import { CommentPane, useAgentic } from "@substation-ai/react";
import { useEffect, useState } from "react";
import { type Contract, loadContract, saveComment } from "./data";
import "@substation-ai/react/styles.css";

export function App() {
  // Holds the contract. It is empty until it has loaded.
  const [contract, setContract] = useState<Contract>();

  // Gets the contract from the server, and shows it.
  const load = () => loadContract().then(setContract);
  useEffect(() => void load(), []);

  // Connects the page to Substation's event log.
  const { commented } = useAgentic("contract:northwind", { commented: saveComment }, { onChange: load });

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
        <CommentPane comments={contract.comments} onComment={commented} />
      </aside>
    </main>
  );
}
