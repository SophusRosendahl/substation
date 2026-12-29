import { SubstationBrowserClient, SubstationProvider } from "@substation-ai/react";
import "@substation-ai/react/styles.css";
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { Guide } from "./Guide";
import { QuotePage } from "./QuotePage";
import "@substation-ai/example-theme/theme.css";
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
const substation = new SubstationBrowserClient({ user: { kind: "human", id: "u_you", name: "Bookings" } });
const STATUS = { waiting: "bg-card", agent: "bg-blue", review: "bg-red", approved: "bg-green" };

/** A new quote: what Crumb & Co. offers, and the customer's message, which goes to the agent. */
function NewQuote({ onStarted }: { onStarted: (id: string) => void }) {
  const [text, setText] = useState("");
  const start = useMutation({ mutationFn: api.start, onSuccess: (flow) => onStarted(flow.id) });
  const menu = useQuery({ queryKey: ["menu"], queryFn: api.menu });
  const trucks = menu.data?.filter((m) => m.per === "party") ?? [];
  const food = menu.data?.filter((m) => m.per === "portion") ?? [];
  return (
    <form className="mx-auto flex w-full max-w-2xl flex-col gap-3 p-8" onSubmit={(e) => (e.preventDefault(), start.mutate({ request: text }))}>
      <h1 className="text-2xl font-extrabold tracking-tight">Who's having a party? 🎉</h1>
      <p className="text-sm">Crumb & Co. brings a food truck to parties. A customer writes what they are celebrating, and the agent turns it into a quote that you check step by step.</p>
      <section className="card flex flex-col gap-3 p-4 text-sm" data-testid="offer">
        <h2 className="font-bold">What we offer</h2>
        <ul className="grid grid-cols-3 gap-3">
          {trucks.map((t) => <li key={t.sku}><span className="mr-1 text-lg">{t.emoji}</span>{t.name}<div className="font-mono text-xs text-muted-foreground">€{t.price}</div></li>)}
        </ul>
        <p className="text-muted-foreground">On the truck, per guest: {food.map((f) => `${f.name.toLowerCase()} €${f.price}`).join(", ")}.</p>
      </section>
      <label className="mt-2 font-bold" htmlFor="request">The customer's message</label>
      <p className="text-sm text-muted-foreground">Paste their email, or write it yourself: what they celebrate, when and where, how many guests, what they want to eat, and any allergies. The agent asks for what is missing.</p>
      <textarea id="request" className="field min-h-40" data-guide="request" placeholder="Hi! My son turns 10 on 3 May. Could you bring the pizza truck for 20 kids?" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex gap-3">
        <button className="btn" data-guide="start" disabled={!text.trim() || start.isPending}>Start the quote →</button>
      </div>
      {start.error && <p className="text-sm text-red-ink" role="alert">{start.error.message}</p>}
    </form>
  );
}

function App() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string>();
  const list = useQuery({ queryKey: ["quotes"], queryFn: api.quotes, refetchInterval: 3000 });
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
        <div className="mt-auto"><Guide quoteId={selected} /></div>
      </aside>
      {selected ? <QuotePage key={selected} id={selected} /> : <NewQuote onStarted={(id) => (qc.invalidateQueries({ queryKey: ["quotes"] }), setSelected(id))} />}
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
