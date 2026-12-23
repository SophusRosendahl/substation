import { useState } from "react";
import { api, useLoad } from "./api";
import { TicketPage } from "./TicketPage";

export function App() {
  const [list, reloadList, error] = useLoad(api.tickets);
  const [open, setOpen] = useState("t_1");
  return (
    <main>
      <nav aria-label="Tickets">
        {error && <p role="alert">{error}</p>}
        {list?.map((t) => (
          <button key={t.id} aria-current={t.id === open} onClick={() => setOpen(t.id)}>
            {t.title}
            <small>
              {t.status.replace("_", " ")} · {t.assignee}
            </small>
          </button>
        ))}
      </nav>
      <TicketPage key={open} id={open} onChanged={reloadList} />
    </main>
  );
}
