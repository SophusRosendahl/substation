import { SubstationBrowserClient, SubstationProvider } from "@substation-ai/react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@substation-ai/react/styles.css";
import "@substation-ai/example-theme/theme.css";
import "./style.css";

// Who is using the page: their changes are recorded in the event log as theirs.
const substation = new SubstationBrowserClient({ user: { kind: "human", id: "u_sam", name: "Sam" } });

createRoot(document.getElementById("root")!).render(
  <SubstationProvider client={substation}>
    <App />
  </SubstationProvider>,
);
