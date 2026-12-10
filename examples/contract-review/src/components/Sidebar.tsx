import { useQuery } from "@tanstack/react-query";
import { FileText, ShieldCheck } from "lucide-react";
import { NavLink } from "react-router-dom";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

const item = ({ isActive }: { isActive: boolean }) =>
  cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted", isActive && "bg-muted font-medium");

export function Sidebar() {
  const docs = useQuery({ queryKey: ["docs"], queryFn: api.docs });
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
        <NavLink to="/rules" className={item}>
          <ShieldCheck className="size-4 shrink-0" />
          Approval rules
        </NavLink>
      </nav>
    </aside>
  );
}
