import { useQuery } from "@tanstack/react-query";
import { FileText, GraduationCap } from "lucide-react";
import { NavLink } from "react-router-dom";
import { restartGuide } from "@/components/Guide";
import { api } from "@/lib/api";

const item = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted ${isActive ? "bg-muted font-medium" : ""}`;

export function Sidebar() {
  const docs = useQuery({ queryKey: ["docs"], queryFn: api.docs });
  return (
    <aside className="flex flex-col border-r border-border p-4">
      <div className="mb-4 text-sm font-semibold">Documents</div>
      <nav className="flex flex-col gap-1">
        {docs.data?.map((d) => (
          <NavLink key={d.id} to={`/docs/${d.id}`} className={item}>
            <FileText className="size-4 shrink-0" />
            <span className="truncate">{d.title}</span>
          </NavLink>
        ))}
      </nav>
      <button type="button" className="mt-auto flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground" onClick={restartGuide} data-testid="guide-restart">
        <GraduationCap className="size-4 shrink-0" />
        Start the guide
      </button>
    </aside>
  );
}
