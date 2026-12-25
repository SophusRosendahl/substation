import { useAgentic, useProposals } from "@substation-ai/react";
import { useState } from "react";
import { api, useLoad } from "./api";
import { Chat } from "./Chat";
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
  const [failed, setFailed] = useState<string>();

  // The page's one save, named by what happens to the week. useAgentic runs it, then records it in the event log
  // (schedule:week messaged), which wakes the agent. It also gives the agent's latest run, and calls onChange when
  // anyone changes the week, the agent too.
  const agent = useAgentic(WEEK, { messaged: (body: string) => api.message(body) }, { onChange: reload });
  // What the agent wants to change but may not on its own: drawn on the grid as dashed shifts.
  const { proposals, approve, reject } = useProposals(WEEK);
  const pending: Pending[] = proposals.filter((p) => p.status === "pending" && p.tool === "assign_shift").map((p) => ({ id: p.id, ...(p.input as { shiftId: string; person: string | null }) }));

  const save = (change: Promise<unknown>) => change.then(() => (setFailed(undefined), reload()), (err: Error) => setFailed(err.message));
  if (error) return <main role="alert">{error}</main>;
  if (!schedule) return <main>Loading…</main>;

  return (
    <main>
      <section>
        <h1>This week</h1>
        <Week schedule={schedule} pending={pending} onAccept={(id) => save(approve(id))} onReject={(id) => save(reject(id))} />
        {failed && <p role="alert">{failed}</p>}
      </section>
      <aside>
        <Chat messages={schedule.chat} working={agent.active ? (agent.run?.progress ?? "Thinking…") : undefined} onSend={(body) => save(agent.messaged(body))} />
      </aside>
    </main>
  );
}
