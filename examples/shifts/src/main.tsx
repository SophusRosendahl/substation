import { AgentosBrowserClient, AgentosProvider } from "@agentos/react";
import "@agentos/react/styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./style.css";

// Who is using the page: their changes are recorded in the event log as theirs.
const agentos = new AgentosBrowserClient({ user: { kind: "human", id: "u_sam", name: "Sam" } });

createRoot(document.getElementById("root")!).render(
  <AgentosProvider client={agentos}>
    <App />
  </AgentosProvider>,
);
