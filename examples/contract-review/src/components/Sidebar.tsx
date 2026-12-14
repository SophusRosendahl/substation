import { useQuery } from "@tanstack/react-query";
import { FileText, ListTodo, ShieldCheck } from "lucide-react";
import { NavLink } from "react-router-dom";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

const item = ({ isActive }: { isActive: boolean }) =>
  cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted", isActive && "bg-muted font-medium");

export function Sidebar() {
  const docs = useQuery({ queryKey: ["docs"], queryFn: api.docs });
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  const mine = tasks.data?.filter((t) => t.assignee === "u_demo" && t.status !== "done").length ?? 0;
  return (
    <aside className="border-r border-border p-4">
      <div className="mb-4 text-sm font-semibold">Contract review</div>
      <nav className="flex flex-col gap-1">
        {docs.data?.map((d) => (
          <NavLink key={d.id} to={`/docs/${d.id}`} className={item}>
            <FileText className="size-4 shrink-0" />
            <span className="truncate">{d.title}</span>
          </NavLink>
        ))}
        <div className="my-2 border-t border-border" />
        <NavLink to="/tasks" className={item}>
          <ListTodo className="size-4 shrink-0" />
          <span className="flex-1">Tasks</span>
          {mine > 0 && <span className="rounded-full bg-blue-600 px-1.5 text-[10px] font-medium text-white" data-testid="my-task-count">{mine}</span>}
        </NavLink>
        <NavLink to="/rules" className={item}>
          <ShieldCheck className="size-4 shrink-0" />
          Approval rules
        </NavLink>
      </nav>
    </aside>
  );
}
