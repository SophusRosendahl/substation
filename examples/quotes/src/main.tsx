import { AgentosBrowserClient, AgentosProvider } from "@agentos/react";
import "@agentos/react/styles.css";
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, session } from "./api";
import { QuotePage } from "./QuotePage";
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
const agentos = new AgentosBrowserClient({ user: { kind: "human", id: "u_sam", name: "Sam (Sales)" } });
const STATUS = { waiting: "bg-neutral-300", agent: "bg-blue-600 animate-pulse", review: "bg-amber-500", approved: "bg-emerald-600" };

/** Step 0: the customer's request, typed or uploaded, goes to the agent. */
function NewQuote({ onStarted }: { onStarted: (id: string) => void }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const start = useMutation({ mutationFn: api.start, onSuccess: (flow) => onStarted(flow.id) });
  const example = async () => {
    const e = await api.example();
    setTitle(e.title);
    setFiles([e.file]);
  };
  return (
    <form className="mx-auto flex max-w-2xl flex-col gap-3 p-8" onSubmit={(e) => (e.preventDefault(), start.mutate({ title, request: { text, files } }))}>
      <h1 className="text-lg font-semibold">New quote</h1>
      <p className="text-sm text-muted-foreground">Add the customer's request. The agent fills in the intake; you check each step before the next one starts.</p>
      <input className="field" placeholder="Title, e.g. Office furniture for Nordlys" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea className="field min-h-32" placeholder="Paste or type the request…" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex items-center gap-3 text-sm">
        <input type="file" accept=".eml,.txt,.md" multiple onChange={async (e) => setFiles(await Promise.all([...(e.target.files ?? [])].map(async (f) => ({ name: f.name, text: await f.text() }))))} />
        <button type="button" className="btn-outline" onClick={example}>Use the example email</button>
      </div>
      {files.map((f) => <pre key={f.name} className="max-h-48 overflow-auto rounded-md bg-muted p-3 text-xs">{f.name}{"\n\n"}{f.text}</pre>)}
      <button className="btn self-start" disabled={!title.trim() || (!text.trim() && !files.length) || start.isPending}>Send to agent →</button>
      {start.error && <p className="text-sm text-red-700" role="alert">{start.error.message}</p>}
    </form>
  );
}

function App() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string>();
  const [user, setUser] = useState(session.user);
  const list = useQuery({ queryKey: ["quotes"], queryFn: api.quotes, refetchInterval: 3000 });
  const people = useQuery({ queryKey: ["people"], queryFn: api.people });
  return (
    <div className="grid h-screen grid-cols-[220px_1fr]">
      <aside className="flex flex-col gap-1 border-r border-border p-4 text-sm">
        <div className="mb-3 font-semibold">Quotes</div>
        <button className="btn-outline mb-2" onClick={() => setSelected(undefined)}>+ New quote</button>
        {list.data?.map((q) => (
          <button key={q.id} onClick={() => setSelected(q.id)} className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted ${q.id === selected ? "bg-muted font-medium" : ""}`}>
            <span className="flex gap-0.5">{q.steps.map((s) => <span key={s.name} className={`size-1.5 rounded-full ${STATUS[s.status]}`} />)}</span>
            <span className="truncate">{q.title}</span>
          </button>
        ))}
        <label className="mt-auto flex flex-col gap-1 text-xs text-muted-foreground">
          You are
          <select className="field" value={user} onChange={(e) => ((session.user = e.target.value), setUser(e.target.value), qc.invalidateQueries())}>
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
      <AgentosProvider client={agentos}>
        <App />
      </AgentosProvider>
    </QueryClientProvider>
  </StrictMode>,
);
