import { Proposals, Questions, useAgentic } from "@substation/react";
import { useCallback, useState } from "react";
import { api, useLoad } from "./api";

const STATUSES = ["todo", "in_progress", "in_review", "done"];

type TicketChange = { status?: string; assignee?: string };
/** A change the agent proposed, in words. */
const describe = ({ status, assignee }: TicketChange) => [status && `Move to ${status.replace("_", " ")}`, assignee && `assign to ${assignee}`].filter(Boolean).join(", ") || "Change the ticket";

export function TicketPage({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [ticket, reload, error] = useLoad(useCallback(() => api.ticket(id), [id]));
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState<string>();
  const refresh = useCallback(() => (reload(), onChanged()), [reload, onChanged]);
  // The page's saves, named by what happens to the ticket. useAgentic runs each as before, then records it in the
  // event log (ticket:<id> commented / updated): a comment that tags @agent wakes the agent. It also gives the
  // agent's latest run on this ticket, and calls onChange when anyone changes the ticket, the agent too.
  const actions = useAgentic(
    `ticket:${id}`,
    {
      commented: (body: string) => api.comment(id, body),
      updated: (status: string) => api.change(id, status),
    },
    { onChange: refresh },
  );
  const save = (change: Promise<unknown>) => change.then(() => (setFailed(undefined), refresh()), (err: Error) => setFailed(err.message));

  if (error) return <article role="alert">{error}</article>;
  if (!ticket) return <article>Loading…</article>;
  return (
    <article>
      <h1>{ticket.title}</h1>
      <p>{ticket.description}</p>
      <p>
        <label>
          Status{" "}
          <select value={ticket.status} onChange={(e) => save(actions.updated(e.target.value))}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace("_", " ")}
              </option>
            ))}
          </select>
        </label>{" "}
        · Assignee {ticket.assignee}
      </p>
      {actions.run && (
        <p className="agent" role="status">
          <b>Agent</b> {actions.active ? (actions.run.progress ?? "working…") : (actions.run.summary ?? actions.run.status)}
        </p>
      )}
      {/* What the agent wants to do but may not on its own (a change whose policy is "propose"), with Accept and Reject.
          The changes it made directly already show above, as the ticket's status and assignee. */}
      <Proposals target={`ticket:${id}`} tool="update_ticket" direct={false} render={(call) => <>{describe(call.input as TicketChange)}</>} />
      {/* What the agent asks before it acts, with its options as buttons. */}
      <Questions target={`ticket:${id}`} />
      <h2>Comments</h2>
      {ticket.comments.map((c) => (
        <p key={c.id}>
          <b>{c.author}</b> {c.body}
        </p>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) void save(actions.commented(draft).then(() => setDraft("")));
        }}
      >
        <textarea aria-label="Comment" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Comment… tag @agent to hand it the ticket" />
        <button>Comment</button>
      </form>
      {failed && <p role="alert">{failed}</p>}
    </article>
  );
}
