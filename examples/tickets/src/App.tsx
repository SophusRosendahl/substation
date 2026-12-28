import { useRunStatus } from "@substation-ai/react";
import { useState } from "react";
import { api, useLoad, type Owner, type Ticket } from "./api";
import { Files } from "./Files";
import { Guide } from "./Guide";
import { TicketPanel } from "./TicketPanel";

const OWNERS: Owner[] = ["Sam", "Alex", "Agent"];

export function Avatar({ owner }: { owner: string }) {
  return <span className={`avatar ${owner === "Agent" ? "avatar-agent" : ""}`} aria-hidden>{owner === "Agent" ? "⚡" : owner[0]}</span>;
}

function Card({ ticket, open, onOpen }: { ticket: Ticket; open: boolean; onOpen: () => void }) {
  const { active, run } = useRunStatus(`ticket:${ticket.id}`);
  return (
    <button className={`card ${open ? "card-open" : ""}`} onClick={onOpen} data-testid="card" data-ticket={ticket.id}>
      <span className="card-title">{ticket.title}</span>
      {ticket.description && <span className="card-description">{ticket.description}</span>}
      <span className="card-foot">
        <Avatar owner={ticket.owner} />
        {ticket.owner}
        {active && <span className="working">{run?.progress ?? "working…"}</span>}
        {ticket.comments.length > 0 && <span className="comments">💬 {ticket.comments.length}</span>}
      </span>
    </button>
  );
}

function NewTicket({ onCreated, onCancel }: { onCreated: (t: Ticket) => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [owner, setOwner] = useState<Owner>("Agent");
  const [error, setError] = useState<string>();
  return (
    <form
      className="new-ticket"
      onSubmit={(e) => {
        e.preventDefault();
        api.create({ title, description, owner }).then(onCreated, (err: Error) => setError(err.message));
      }}
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
    >
      <input autoFocus aria-label="Title" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea aria-label="Description" placeholder="What needs doing?" value={description} onChange={(e) => setDescription(e.target.value)} />
      <div className="row">
        <label className="owner-pick">
          Owner
          <select value={owner} onChange={(e) => setOwner(e.target.value as Owner)} aria-label="Owner">
            {OWNERS.map((o) => <option key={o}>{o}</option>)}
          </select>
        </label>
        <span className="spacer" />
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={!title.trim()}>Create</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function Board({ onOpenFile }: { onOpenFile: (name: string) => void }) {
  const [tickets, reload, error] = useLoad(api.tickets);
  const [open, setOpen] = useState<string>();
  const [adding, setAdding] = useState(false);
  const column = (status: Ticket["status"], title: string) => {
    const list = (tickets ?? []).filter((t) => t.status === status);
    return (
      <section className="column" aria-label={title}>
        <h2>
          <span className={`dot dot-${status}`} /> {title} <span className="count">{list.length}</span>
          {status === "active" && <button className="add" onClick={() => setAdding(true)} aria-label="New ticket">+</button>}
        </h2>
        {status === "active" && adding && <NewTicket onCancel={() => setAdding(false)} onCreated={(t) => (setAdding(false), reload(), setOpen(t.id))} />}
        {list.map((t) => <Card key={t.id} ticket={t} open={t.id === open} onOpen={() => setOpen(t.id)} />)}
        {!list.length && !(status === "active" && adding) && <p className="empty">{status === "active" ? "Nothing to do." : "Nothing done yet."}</p>}
      </section>
    );
  };
  return (
    <div className={`board ${open ? "with-panel" : ""}`}>
      <header>
        <h1>Tickets</h1>
        <button className="primary" onClick={() => setAdding(true)}>New ticket</button>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="columns">
        {column("active", "Active")}
        {column("done", "Done")}
      </div>
      {open && <TicketPanel key={open} id={open} onChanged={reload} onClose={() => setOpen(undefined)} onOpenFile={onOpenFile} />}
    </div>
  );
}

export function App() {
  const [view, setView] = useState<"tickets" | "files">("tickets");
  const [file, setFile] = useState<string>();
  return (
    <main>
      <nav aria-label="Pages">
        <div className="brand">Tickets</div>
        <button data-page="tickets" aria-current={view === "tickets"} onClick={() => setView("tickets")}>▦ Board</button>
        <button data-page="files" aria-current={view === "files"} onClick={() => setView("files")}>🗂 Agent's files</button>
        <Guide view={view} />
        <div className="me"><Avatar owner="Sam" /> Sam</div>
      </nav>
      {view === "tickets" ? <Board onOpenFile={(name) => (setFile(name), setView("files"))} /> : <Files open={file} />}
    </main>
  );
}
