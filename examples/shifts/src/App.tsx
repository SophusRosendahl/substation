import { RunSteps, useAgentic, useProposals } from "@substation/react";
import { useState } from "react";
import { api, useLoad, type Schedule, type Shift } from "./api";
import { Messages } from "./Messages";
import { Week } from "./Week";

const WEEK = "schedule:week";
/** A change to a shift that the agent proposed and the manager has not decided yet. */
export interface Pending {
  id: string;
  shiftId: string;
  person: string | null;
}

export function App() {
  const [schedule, reload, error] = useLoad(api.schedule);
  const [selected, setSelected] = useState<string>();
  const [failed, setFailed] = useState<string>();

  // The page's saves, named by what happens to the week. useAgentic runs each as before, then records it in the
  // event log (schedule:week messaged / noted / assigned). A chat message wakes the agent, and so does a note that
  // tags @agent. It also gives the agent's latest run, and calls onChange when anyone changes the week, the agent too.
  const actions = useAgentic(
    WEEK,
    {
      messaged: (body: string) => api.message(body),
      noted: (shiftId: string, body: string) => api.note(shiftId, body),
      assigned: (shiftId: string, person: string | null) => api.assign(shiftId, person),
    },
    { onChange: reload },
  );
  // What the agent wants to change but may not on its own: drawn on the grid as dashed shifts.
  const { proposals, approve, reject } = useProposals(WEEK);
  const pending: Pending[] = proposals.filter((p) => p.status === "pending" && p.action === "assign_shift").map((p) => ({ id: p.id, ...(p.input as { shiftId: string; person: string | null }) }));

  const save = (change: Promise<unknown>) => change.then(() => (setFailed(undefined), reload()), (err: Error) => setFailed(err.message));
  if (error) return <main role="alert">{error}</main>;
  if (!schedule) return <main>Loading…</main>;
  const shift = schedule.shifts.find((s) => s.id === selected);

  return (
    <main>
      <section>
        <h1>This week</h1>
        <Week schedule={schedule} pending={pending} selected={selected} onSelect={setSelected} onAccept={(id) => save(approve(id))} onReject={(id) => save(reject(id))} />
        {failed && <p role="alert">{failed}</p>}
        {shift && <ShiftPanel shift={shift} schedule={schedule} onAssign={(person) => save(actions.assigned(shift.id, person))} onNote={(body) => save(actions.noted(shift.id, body))} />}
      </section>
      <aside>
        <h2>Chat with the agent</h2>
        <Messages messages={schedule.chat} placeholder="Maria is out Thursday, cover her shift" onSend={(body) => save(actions.messaged(body))} />
        {actions.run && (
          <>
            <p className="agent" role="status">
              <b>Agent</b> {actions.active ? (actions.run.progress ?? "working…") : (actions.run.summary ?? actions.run.status)}
            </p>
            {/* Every call the agent made in its latest run, with what the policy decided. */}
            <RunSteps runId={actions.run.id} />
          </>
        )}
      </aside>
    </main>
  );
}

/** One shift: who works it (a person changes it with the menu) and its notes. */
function ShiftPanel({ shift, schedule, onAssign, onNote }: { shift: Shift; schedule: Schedule; onAssign: (person: string | null) => void; onNote: (body: string) => void }) {
  return (
    <article>
      <h2>
        {shift.day} {shift.slot} · {shift.role}
      </h2>
      <label>
        Works it{" "}
        <select value={shift.person ?? ""} onChange={(e) => onAssign(e.target.value || null)}>
          <option value="">Open</option>
          {schedule.people.filter((p) => p.roles.includes(shift.role)).map((p) => (
            <option key={p.name}>{p.name}</option>
          ))}
        </select>
      </label>
      <Messages messages={shift.notes} placeholder="A note… tag @agent to hand it the shift" onSend={onNote} />
    </article>
  );
}
