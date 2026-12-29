import { CommentPane, EditProposals, TextDocument, useAgentic, useTextSuggestions } from "@substation-ai/react";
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
  const { commented, active } = useAgentic("contract:northwind", { commented: saveComment }, { onChange: load });

  // The agent's suggestions that wait for your answer.
  const suggestions = useTextSuggestions("contract:northwind", "change_text");

  if (!contract) return null;
  return (
    <main>
      {/* On the left: the contract */}
      <article>
        <h1>{contract.title}</h1>
        <TextDocument blocks={contract.sections} suggestions={suggestions} />
      </article>

      {/* On the right: the comment pane */}
      <aside>
        {/* The agent's suggestions */}
        {active && <p>The agent is working…</p>}
        <EditProposals target="contract:northwind" tool="change_text" />

        <CommentPane comments={contract.comments} onComment={commented} />
      </aside>
    </main>
  );
}
