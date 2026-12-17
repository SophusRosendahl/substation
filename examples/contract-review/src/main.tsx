import { parseArtifact } from "@agentos/core";
import { AgentosBrowserClient, AgentosProvider, type NavigateTo } from "@agentos/react";
import "@agentos/react/styles.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useCallback, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { DocPage } from "@/pages/DocPage";
import { RulesPage } from "@/pages/RulesPage";
import { TasksPage } from "@/pages/TasksPage";
import "./index.css";

// One retry: the app's errors (e.g. an unknown document) state the fix, so show them soon.
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
const agentos = new AgentosBrowserClient({ user: { kind: "human", id: "u_demo", name: "Sam (Legal)" } });

/** Links in the agent's components route to the artifact's page; the connector then scrolls to the spot. */
function Agentos({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const onNavigate = useCallback(
    ({ artifact }: NavigateTo) => {
      const { type, id } = parseArtifact(artifact);
      if (type === "doc") navigate(`/docs/${id}`);
      if (type === "task") navigate(`/tasks/${id}`);
    },
    [navigate],
  );
  return (
    <AgentosProvider client={agentos} onNavigate={onNavigate}>
      {children}
    </AgentosProvider>
  );
}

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
      <BrowserRouter>
        <Agentos>
          <Routes>
            <Route path="/" element={<Navigate to="/docs/contract" replace />} />
            <Route path="/docs/:docId" element={<DocRoute />} />
            <Route path="/rules" element={<RulesPage />} />
            <Route path="/tasks" element={<TasksRoute />} />
            <Route path="/tasks/:taskId" element={<TasksRoute />} />
          </Routes>
        </Agentos>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
