import { useAgentic } from "@substation-ai/react";
import { useCallback, useState } from "react";
import { api, useLoad, type Owner } from "./api";
import { Avatar } from "./App";

const OWNERS: Owner[] = ["Sam", "Alex", "Agent"];

/** One ticket, beside the board: its owner, its status, its comments, and what the agent is doing. */
export function TicketPanel({ id, onChanged, onClose }: { id: string; onChanged: () => void; onClose: () => void }) {
  const [ticket, reload, error] = useLoad(useCallback(() => api.ticket(id), [id]));
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState<string>();
  const refresh = useCallback(() => (reload(), onChanged()), [reload, onChanged]);
  // The agent's latest run on this ticket, and a refresh whenever anyone (the agent too) changes it.
  const agent = useAgentic(`ticket:${id}`, {}, { onChange: refresh });
  const save = (change: Promise<unknown>) => change.then(() => (setFailed(undefined), refresh()), (err: Error) => setFailed(err.message));

  if (error) return <aside className="panel" role="alert">{error}</aside>;
  if (!ticket) return <aside className="panel">Loading…</aside>;
  return (
    <aside className="panel" aria-label={ticket.title} data-testid="panel">
      <div className="panel-top">
        <button className="ghost" onClick={onClose} aria-label="Close">✕</button>
        <span className="spacer" />
        <button className="ghost danger" onClick={() => confirm(`Delete "${ticket.title}"?`) && save(api.remove(id).then(onClose))} data-testid="delete">Delete</button>
      </div>
      <h2>{ticket.title}</h2>
      <p className="description">{ticket.description || "No description."}</p>
      <dl>
        <dt>Owner</dt>
        <dd>
          <Avatar owner={ticket.owner} />
          <select value={ticket.owner} onChange={(e) => save(api.change(id, { owner: e.target.value as Owner }))} aria-label="Owner" data-testid="owner">
            {OWNERS.map((o) => <option key={o}>{o}</option>)}
          </select>
        </dd>
        <dt>Status</dt>
        <dd className="toggle">
          {(["active", "done"] as const).map((s) => (
            <button key={s} aria-pressed={ticket.status === s} onClick={() => save(api.change(id, { status: s }))}>{s === "active" ? "Active" : "Done"}</button>
          ))}
        </dd>
      </dl>
      {agent.run && (
        <p className={`agent ${agent.active ? "agent-active" : ""}`} role="status">
          <Avatar owner="Agent" /> {agent.active ? (agent.run.progress ?? "Working…") : (agent.run.summary ?? agent.run.status)}
        </p>
      )}
      <h3>Comments</h3>
      {ticket.comments.map((c) => (
        <div key={c.id} className="comment">
          <Avatar owner={c.author} /> <div><b>{c.author}</b><p>{c.body}</p></div>
        </div>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) void save(api.comment(id, draft).then(() => setDraft("")));
        }}
      >
        <textarea aria-label="Comment" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Comment… tag @agent to ask the agent" />
        <button className="primary" disabled={!draft.trim()}>Comment</button>
      </form>
      {failed && <p role="alert">{failed}</p>}
    </aside>
  );
}
