import { AgentosBrowserClient, AgentosProvider } from "@agentos/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { DocPage } from "@/pages/DocPage";
import { RulesPage } from "@/pages/RulesPage";
import "./index.css";

const queryClient = new QueryClient();
const agentos = new AgentosBrowserClient({ user: { kind: "human", id: "u_demo", name: "Sam (Legal)" } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AgentosProvider client={agentos}>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Navigate to="/docs/contract" replace />} />
            <Route path="/docs/:docId" element={<DocPage />} />
            <Route path="/rules" element={<RulesPage />} />
          </Routes>
        </BrowserRouter>
      </AgentosProvider>
    </QueryClientProvider>
  </StrictMode>,
);
