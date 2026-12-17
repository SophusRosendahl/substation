import { parseArtifact } from "@agentos/core";
import { AgentosBrowserClient, AgentosProvider, type DescribeEffect, type NavigateTo } from "@agentos/react";
import "@agentos/react/styles.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { ProposeEditInput } from "@/lib/api";
import { DocPage } from "@/pages/DocPage";
import { RulesPage } from "@/pages/RulesPage";
import { TasksPage } from "@/pages/TasksPage";
import "./index.css";

// One retry: the app's errors (e.g. an unknown document) state the fix, so show them soon.
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
const agentos = new AgentosBrowserClient({ user: { kind: "human", id: "u_demo", name: "Sam (Legal)" } });

/** Scrolls to an element once it is on the page (a route change renders it a moment later) and flashes it. */
function flash(selector: string, tries = 20) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) {
    if (tries) setTimeout(() => flash(selector, tries - 1), 100);
    return;
  }
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.focus({ preventScroll: true });
  el.classList.remove("flash");
  void el.offsetWidth; // restart the animation
  el.classList.add("flash");
}

/** How a run's changes read under the comment or ticket that started it. */
const describeEffect: DescribeEffect = ({ tool, input, target }) => {
  const i = input as Record<string, string | undefined>;
  switch (tool) {
    case "propose_edit": {
      const n = ProposeEditInput.safeParse(input).data?.edits.length ?? 0;
      return `${n === 1 ? "1 edit" : `${n} edits`} to the ${target ? parseArtifact(target).id : "document"}`;
    }
    case "reply_to_thread": return "Reply in this thread";
    case "update_task": return [i.status && `Status: ${i.status.replaceAll("_", " ")}`, i.assignee && "reassigned"].filter(Boolean).join(", ") || "Ticket updated";
    case "comment_on_task": return "Comment on the ticket";
    case "create_task": return `New task: ${i.title ?? ""}`;
    default: return tool;
  }
};

/** Where a link in an agent component (e.g. "propose_edit on doc:contract") takes the reader. */
function Agentos({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const onNavigate = ({ artifact, proposal }: NavigateTo) => {
    const { type, id } = parseArtifact(artifact);
    if (type === "doc") navigate(`/docs/${id}`);
    if (type === "task") navigate(`/tasks/${id}`);
    if (proposal) flash(`[data-agentos-proposal="${CSS.escape(proposal)}"]`);
    else if (type === "thread") flash(`[data-thread="${CSS.escape(id)}"]`);
  };
  return (
    <AgentosProvider client={agentos} onNavigate={onNavigate} describeEffect={describeEffect}>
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
