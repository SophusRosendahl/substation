/** One quote: its steps, the selected step's output (what the agent made) and, on the right, the review: sign-off and comments. */
import { AgentFields, AgentStatus, MentionText, MentionTextarea, mentionsAgent, useRunStatus, useSubstationEvents } from "@substation-ai/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type MenuOffer, type PdfVersion, type Quote, type Step } from "./api";

const STEPS: Record<string, [emoji: string, title: string]> = { party: ["🎈", "The party"], menu: ["🌮", "Truck and menu"], quote: ["💌", "The quote"] };
const FIELDS: [string, string][] = [
  ["occasion", "Occasion"], ["customer", "Who is asking"], ["email", "Email"], ["date", "Date"],
  ["guests", "Guests"], ["place", "Place"], ["food", "Food wishes"], ["allergies", "Allergies"],
];
/** 2027-06-12 as "Saturday 12 June 2027". */
const day = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : (iso ?? null));
const eur = (n: number) => `€${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function StepTab({ quote, step, selected, onSelect }: { quote: Quote; step: Step; selected: boolean; onSelect: () => void }) {
  const { active } = useRunStatus(`step:${quote.id}-${step.name}`);
  const status = active ? "Agent working…" : { waiting: "Waiting", agent: "With the agent", review: "Ready for review", approved: "Approved" }[step.status];
  return (
    <button onClick={onSelect} className={`flex-1 rounded-lg border px-3 py-2 text-left text-sm ${selected ? "border-primary bg-card shadow-sm" : "border-border"}`} data-testid={`step-${step.name}`}>
      <div className="font-medium">{STEPS[step.name]?.join(" ")}</div>
      <div className={`text-xs ${active ? "text-blue-700" : step.status === "approved" ? "text-emerald-700" : step.status === "review" ? "text-amber-700" : "text-muted-foreground"}`}>{status}</div>
    </button>
  );
}

function MenuTable({ offer }: { offer: MenuOffer | undefined }) {
  if (!offer) return <p className="text-sm text-muted-foreground">The agent picks a truck and a menu once the party is approved.</p>;
  return (
    <table className="w-full rounded-lg border border-border bg-card text-sm" data-testid="menu">
      <thead className="text-left text-xs text-muted-foreground">
        <tr><th className="p-3">On the truck</th><th className="text-right">Qty</th><th className="text-right">Each</th><th className="text-right">Discount</th><th className="p-3 text-right">Total</th></tr>
      </thead>
      <tbody>
        {offer.lines.map((l) => (
          <tr key={l.sku} className="border-t border-border">
            <td className="p-3"><span className="mr-2 text-lg">{l.emoji}</span>{l.name}{l.why && <div className="pl-8 text-xs text-muted-foreground">{l.why}</div>}</td>
            <td className="text-right">{l.qty}</td>
            <td className="text-right">{eur(l.price)}</td>
            <td className="text-right">{l.discount ? <span className={l.discount > 15 ? "rounded bg-amber-100 px-1 text-amber-800" : ""}>{l.discount}%</span> : "–"}</td>
            <td className="p-3 text-right">{eur(l.net)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot className="border-t-2 border-primary font-semibold">
        <tr><td className="p-3">Total, VAT included</td><td /><td /><td className="text-right text-xs font-normal text-muted-foreground line-through">{offer.list > offer.net && eur(offer.list)}</td><td className="p-3 text-right">{eur(offer.net)}</td></tr>
      </tfoot>
    </table>
  );
}

function Pdf({ quote, versions }: { quote: Quote; versions: PdfVersion[] }) {
  const [picked, setPicked] = useState<number>();
  const v = versions.find((x) => x.n === picked) ?? versions.at(-1);
  if (!v) return <p className="text-sm text-muted-foreground">The agent makes the quote PDF once the menu is approved.</p>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-sm">
        {[...versions].reverse().map((x) => (
          <button key={x.n} className={x.n === v.n ? "btn" : "btn-outline"} onClick={() => setPicked(x.n)}>v{x.n} · {new Date(x.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</button>
        ))}
        <a className="btn-outline ml-auto" href={api.pdfUrl(quote.id, v.n)} download={`quote-${quote.id}-v${v.n}.pdf`}>Download PDF</a>
      </div>
      <iframe title="Quote PDF" src={`${api.pdfUrl(quote.id, v.n)}#toolbar=0&navpanes=0`} className="h-[560px] w-full rounded-md border border-border" />
      <div className="rounded-md border border-border bg-card p-3 text-sm">
        <div className="text-xs text-muted-foreground">Email to {v.email.to || "the customer"} · drafted by the agent</div>
        <div className="font-medium">{v.email.subject}</div>
        <p className="whitespace-pre-wrap">{v.email.body}</p>
      </div>
    </div>
  );
}

function Review({ quote, step, user }: { quote: Quote; step: Step; user: string }) {
  const qc = useQueryClient();
  const stepId = `${quote.id}-${step.name}`;
  const [body, setBody] = useState("");
  const people = useQuery({ queryKey: ["people"], queryFn: api.people });
  const name = (id: string) => (id === "agent" ? "Agent" : people.data?.find((p) => p.id === id)?.name ?? id);
  const refresh = () => qc.invalidateQueries({ queryKey: ["quote", quote.id] });
  const approve = useMutation({ mutationFn: () => api.approve(stepId), onSuccess: refresh });
  const comment = useMutation({ mutationFn: () => api.comment(stepId, body), onSuccess: () => (setBody(""), refresh()) });
  const last = quote.steps.at(-1) === step;
  return (
    <aside className="flex flex-col gap-4 overflow-y-auto border-l border-border p-4 text-sm">
      <AgentStatus about={`step:${stepId}`} />
      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">Your review</h2>
        {step.status === "review" ? (
          <>
            {[...step.signOffs, ...step.pending].map((id) => <div key={id}>{step.signOffs.includes(id) ? "✓" : "○"} {name(id)}</div>)}
            {step.pending.includes(user) && (
              <button className="btn" data-guide="approve" onClick={() => approve.mutate()} disabled={approve.isPending || !!step.blocked}>{step.pending.length > 1 ? "Approve" : last ? "Approve the quote" : "Approve and start the next step"}</button>
            )}
            {step.blocked && <p className="rounded-md bg-red-50 p-2 text-red-700" data-testid="blocked">{step.blocked}</p>}
            {approve.error && <p className="text-red-700" role="alert">{approve.error.message}</p>}
          </>
        ) : (
          <p className="text-muted-foreground">{{ waiting: "Starts when the step before it is approved.", agent: "The agent is on it. Comment below to steer it.", approved: last ? "Quote approved: download the PDF and send it." : "Approved.", review: "" }[step.status]}</p>
        )}
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">Comments</h2>
        {quote.comments.filter((c) => c.step === step.name).map((c) => (
          <div key={c.id} className={`rounded-md p-2 ${c.authorId === "agent" ? "bg-blue-50" : "bg-muted"}`} data-testid="comment">
            <div className="text-xs font-medium">{name(c.authorId)}</div>
            <MentionText text={c.body} />
          </div>
        ))}
        <form className="flex flex-col gap-2" data-guide="comment" onSubmit={(e) => (e.preventDefault(), body.trim() && comment.mutate())}>
          <MentionTextarea className="min-h-16" placeholder="Comment, or @agent to hand the step back…" value={body} onChange={(e) => setBody(e.target.value)} />
          <button className="btn self-end" disabled={!body.trim() || comment.isPending}>{mentionsAgent(body) ? "Send to agent" : "Comment"}</button>
          {comment.error && <p className="text-red-700" role="alert">{comment.error.message}</p>}
        </form>
      </section>
    </aside>
  );
}

export function QuotePage({ id, user }: { id: string; user: string }) {
  const qc = useQueryClient();
  const quote = useQuery({ queryKey: ["quote", id], queryFn: () => api.quote(id) });
  // People's changes and the agent's are both recorded on the quote (the agent's through its tools' `within`).
  useSubstationEvents(`flow:${id}`, () => (qc.invalidateQueries({ queryKey: ["quote", id] }), qc.invalidateQueries({ queryKey: ["quotes"] })));
  const [picked, setPicked] = useState<string>();
  if (!quote.data) return <p className="p-8 text-sm text-muted-foreground">{quote.error?.message ?? "Loading…"}</p>;
  const q = quote.data;
  const current = q.steps.find((s) => s.status !== "approved") ?? q.steps.at(-1)!;
  const step = q.steps.find((s) => s.name === picked) ?? current;
  const party = q.steps[0]!;
  return (
    <div className="grid min-h-0 grid-cols-[1fr_360px]">
      <main className="flex flex-col gap-4 overflow-y-auto p-6">
        <h1 className="text-lg font-semibold">{q.title}</h1>
        <nav className="flex gap-2">{q.steps.map((s) => <StepTab key={s.name} quote={q} step={s} selected={s === step} onSelect={() => setPicked(s.name)} />)}</nav>
        {step.name === "party" && (
          <>
            <AgentFields about={`step:${id}-party`} fields={FIELDS.map(([name, label]) => ({ name, label, set: name in party.fields, value: name === "date" ? day(party.fields.date?.value) : (party.fields[name]?.value ?? null), ...(party.fields[name]?.source ? { source: party.fields[name]!.source! } : {}) }))} />
            <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">What the customer wrote</summary>
              <pre className="mt-2 whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{q.request}</pre>
            </details>
          </>
        )}
        {step.name === "menu" && <MenuTable offer={step.data as MenuOffer | undefined} />}
        {step.name === "quote" && <Pdf quote={q} versions={(step.data as { versions?: PdfVersion[] } | undefined)?.versions ?? []} />}
      </main>
      <Review quote={q} step={step} user={user} />
    </div>
  );
}
