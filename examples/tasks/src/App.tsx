import { useCallback, useEffect, useState } from "react";
import { STATUSES, type Ticket } from "../server/schema";
import { api } from "./api";

/** Loads with `load` and returns the result, plus `reload`. */
function useLoad<T>(load: () => Promise<T>) {
  const [value, setValue] = useState<T>();
  const reload = useCallback(() => void load().then(setValue), [load]);
  useEffect(reload, [reload]);
  return [value, reload] as const;
}

function TicketPage({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [ticket, reload] = useLoad(useCallback(() => api.ticket(id), [id]));
  const [draft, setDraft] = useState("");
  // The page's saves, by what happened to the ticket.
  const act = {
    commented: (body: string) => api.comment(id, body),
    updated: (status: Ticket["status"]) => api.change(id, { status }),
  };
  if (!ticket) return null;
  return (
    <article>
      <h1>{ticket.title}</h1>
      <p>{ticket.description}</p>
      <label>
        Status{" "}
        <select value={ticket.status} onChange={(e) => act.updated(e.target.value as Ticket["status"]).then(() => (reload(), onChanged()))}>
          {STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
        </select>
      </label>{" "}
      · Assignee {ticket.assignee}
      <h2>Comments</h2>
      {ticket.comments.map((c) => <p key={c.id}><b>{c.author}</b> {c.body}</p>)}
      <form onSubmit={(e) => (e.preventDefault(), draft.trim() && act.commented(draft).then(() => (setDraft(""), reload())))}>
        <textarea value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Comment…" />
        <button>Comment</button>
      </form>
    </article>
  );
}

export function App() {
  const [list, reload] = useLoad(api.tickets);
  const [open, setOpen] = useState("t_1");
  return (
    <main>
      <nav>
        {list?.map((t) => (
          <button key={t.id} aria-current={t.id === open} onClick={() => setOpen(t.id)}>
            {t.title} <small>{t.status.replace("_", " ")} · {t.assignee}</small>
          </button>
        ))}
      </nav>
      <TicketPage key={open} id={open} onChanged={reload} />
    </main>
  );
}
