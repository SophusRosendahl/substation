import { AgentosBrowserClient, AgentosProvider } from "@agentos/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import { DocPage } from "@/pages/DocPage";
import { RulesPage } from "@/pages/RulesPage";
import { TasksPage } from "@/pages/TasksPage";
import "./index.css";

// One retry: the app's errors (e.g. an unknown document) state the fix, so show them soon.
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
const agentos = new AgentosBrowserClient({ user: { kind: "human", id: "u_demo", name: "Sam (Legal)" } });

function TasksRoute() {
  const { taskId } = useParams();
  return <TasksPage taskId={taskId} />;
}

/** A fresh page per document, so a selection or draft never carries over to another document. */
function DocRoute() {
  const { docId = "contract" } = useParams();
  return <DocPage key={docId} docId={docId} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AgentosProvider client={agentos}>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Navigate to="/docs/contract" replace />} />
            <Route path="/docs/:docId" element={<DocRoute />} />
            <Route path="/rules" element={<RulesPage />} />
            <Route path="/tasks" element={<TasksRoute />} />
            <Route path="/tasks/:taskId" element={<TasksRoute />} />
          </Routes>
        </BrowserRouter>
      </AgentosProvider>
    </QueryClientProvider>
  </StrictMode>,
);
