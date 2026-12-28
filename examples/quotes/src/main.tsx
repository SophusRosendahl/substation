import { SubstationBrowserClient, SubstationProvider } from "@substation-ai/react";
import "@substation-ai/react/styles.css";
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, session } from "./api";
import { Guide } from "./Guide";
import { QuotePage } from "./QuotePage";
import "@substation-ai/example-theme/theme.css";
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
const substation = new SubstationBrowserClient({ user: { kind: "human", id: "u_sam", name: "Sam (Bookings)" } });
const STATUS = { waiting: "bg-card", agent: "bg-blue", review: "bg-red", approved: "bg-green" };

/** Step 0: what the customer wrote, typed or pasted, goes to the agent. */
function NewQuote({ onStarted }: { onStarted: (id: string) => void }) {
  const [text, setText] = useState("");
  const start = useMutation({ mutationFn: api.start, onSuccess: (flow) => onStarted(flow.id) });
  const example = async () => setText((await api.example()).request);
  return (
    <form className="mx-auto flex w-full max-w-2xl flex-col gap-3 p-8" onSubmit={(e) => (e.preventDefault(), start.mutate({ request: text }))}>
      <h1 className="text-2xl font-extrabold tracking-tight">Who's having a party? 🎉</h1>
      <p className="text-sm text-muted-foreground">Paste what the customer wrote. The agent plans the party, picks a truck and writes the quote, and you check each step.</p>
      <textarea className="field min-h-64" aria-label="What the customer wrote" placeholder={'Paste an email, or just type "birthday, help!"'} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex gap-3">
        <button className="btn" data-guide="start" disabled={!text.trim() || start.isPending}>Start the quote →</button>
        <button type="button" className="btn-outline" data-guide="example" onClick={example}>Use the example email</button>
      </div>
      {start.error && <p className="text-sm text-red-ink" role="alert">{start.error.message}</p>}
    </form>
  );
}

function App() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string>();
  const [user, setUser] = useState(session.user);
  const list = useQuery({ queryKey: ["quotes"], queryFn: api.quotes, refetchInterval: 3000 });
  const people = useQuery({ queryKey: ["people"], queryFn: api.people });
  // The app's API and the agent's components both act as the person picked here.
  const switchTo = (id: string) => {
    session.user = id;
    substation.user = { kind: "human", id, name: people.data?.find((p) => p.id === id)?.name ?? id };
    setUser(id);
    qc.invalidateQueries();
  };
  return (
    <div className="grid h-screen grid-cols-[300px_1fr]">
      <aside className="flex flex-col gap-1 overflow-y-auto border-r-2 border-border bg-background p-4 text-sm">
        <div className="mb-3 text-lg font-extrabold tracking-tight">🚚 Crumb & Co.</div>
        <button className="btn-outline mb-2" onClick={() => setSelected(undefined)}>+ New quote</button>
        {list.data?.map((q) => (
          <button key={q.id} onClick={() => setSelected(q.id)} className={`flex items-center gap-2 border-2 px-2 py-1.5 text-left hover:bg-muted ${q.id === selected ? "border-border bg-card font-semibold" : "border-transparent"}`}>
            <span className="flex gap-0.5">{q.steps.map((s) => <span key={s.name} className={`size-2.5 border-[1.5px] border-border ${STATUS[s.status]}`} />)}</span>
            <span className="truncate">{q.title}</span>
          </button>
        ))}
        <div className="mt-auto mb-3"><Guide quoteId={selected} /></div>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          You are
          <select className="field" value={user} onChange={(e) => switchTo(e.target.value)}>
            {people.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </aside>
      {selected ? <QuotePage key={selected} id={selected} user={user} /> : <NewQuote onStarted={(id) => (qc.invalidateQueries({ queryKey: ["quotes"] }), setSelected(id))} />}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SubstationProvider client={substation}>
        <App />
      </SubstationProvider>
    </QueryClientProvider>
  </StrictMode>,
);
