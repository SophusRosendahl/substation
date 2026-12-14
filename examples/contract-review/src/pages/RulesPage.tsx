/**
 * Approval rules: what happens to the agent's edits, per document or section.
 * Stored in the app's data; the propose_edit policy reads them on every call,
 * and the engine re-checks them when someone approves a proposal.
 */
import { useAgentosEvents } from "@agentos/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { RuleBadge, decisionLabel } from "@/components/RuleBadge";
import { Sidebar } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api, type Rule } from "@/lib/api";
import { cn } from "@/lib/utils";

const selectClass = "h-9 w-full rounded-md border border-border bg-card px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Rule changes are recorded on the document they cover, so another tab's edits show up here live. */
function WatchRules({ docId }: { docId: string }) {
  const qc = useQueryClient();
  useAgentosEvents(`doc:${docId}`, (e) => {
    if (e.artifact.startsWith("rule:")) qc.invalidateQueries({ queryKey: ["rules"] });
  });
  return null;
}

function NewRule() {
  const qc = useQueryClient();
  const docs = useQuery({ queryKey: ["docs"], queryFn: api.docs });
  const rules = useQuery({ queryKey: ["rules"], queryFn: api.rules });
  const [docId, setDocId] = useState("contract");
  const [blockId, setBlockId] = useState("");
  const [decision, setDecision] = useState<Rule["decision"]>("auto");
  const [note, setNote] = useState("");
  const doc = useQuery({ queryKey: ["doc", docId], queryFn: () => api.doc(docId) });
  // One rule per document or section: saving replaces the rule the scope has.
  const existing = rules.data?.find((r) => r.docId === docId && (r.blockId ?? "") === blockId);
  const add = useMutation({
    mutationFn: api.setRule,
    onSuccess: () => {
      setNote("");
      qc.invalidateQueries({ queryKey: ["rules"] });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Set a rule</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="grid grid-cols-2 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate({ docId, decision, note, ...(blockId ? { blockId } : {}) });
          }}
        >
          <label className="flex flex-col gap-1 text-xs font-medium">
            Document
            <select className={selectClass} value={docId} onChange={(e) => { setDocId(e.target.value); setBlockId(""); }} data-testid="rule-doc">
              {docs.data?.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            Applies to
            <select className={selectClass} value={blockId} onChange={(e) => setBlockId(e.target.value)} data-testid="rule-section">
              <option value="">Whole document</option>
              {doc.data?.blocks.map((b) => (
                <option key={b.id} value={b.id}>{b.text.slice(0, 48)}…</option>
              ))}
            </select>
          </label>
          <div className="col-span-2 flex flex-col gap-1 text-xs font-medium">
            <span id="rule-decision">When the agent edits it</span>
            <div className="grid grid-cols-3 gap-2" role="group" aria-labelledby="rule-decision">
              {(Object.keys(decisionLabel) as Rule["decision"][]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDecision(d)}
                  aria-pressed={decision === d}
                  className={cn("rounded-md border px-3 py-2 text-left text-sm", decision === d ? "border-primary bg-muted" : "border-border bg-card hover:bg-muted")}
                  data-testid={`rule-decision-${d}`}
                >
                  <div className="font-medium">{decisionLabel[d]}</div>
                  <div className="text-xs font-normal text-muted-foreground">
                    {d === "auto" ? "Edits land at once" : d === "propose" ? "Shown as tracked changes" : "The agent is refused"}
                  </div>
                </button>
              ))}
            </div>
          </div>
          <label className="col-span-2 flex flex-col gap-1 text-xs font-medium">
            Note (shown to the agent and in the thread)
            <input className={selectClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Indemnities need a lawyer" />
          </label>
          <div className="col-span-2 flex items-center gap-3">
            <Button type="submit" size="sm" disabled={add.isPending} data-testid="rule-add">
              <Plus /> {existing ? "Replace rule" : "Add rule"}
            </Button>
            {existing && !add.error && (
              <span className="text-xs text-muted-foreground">Replaces the current rule: {decisionLabel[existing.decision]}</span>
            )}
            {add.error && <span className="text-xs text-red-700" role="alert">{add.error.message}</span>}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function RulesPage() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ["rules"], queryFn: api.rules });
  const docs = useQuery({ queryKey: ["docs"], queryFn: api.docs });
  const remove = useMutation({ mutationFn: api.deleteRule, onSuccess: () => qc.invalidateQueries({ queryKey: ["rules"] }) });
  const title = (id: string) => docs.data?.find((d) => d.id === id)?.title ?? id;
  const problem = rules.error ?? docs.error ?? remove.error;

  return (
    <div className="grid min-h-screen grid-cols-[220px_1fr]">
      <Sidebar />
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-10 py-10">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Approval rules</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Decide what happens when the agent edits a document. Each document and each section has at most one rule; a section rule overrides
            the document rule, and with no rule, edits ask for approval (or apply directly when the comment picked Edit directly). When one request touches several sections, the strictest rule wins.
            Rules are checked again when someone accepts a suggestion.
          </p>
        </div>
        {docs.data?.map((d) => <WatchRules key={d.id} docId={d.id} />)}
        <Card>
          <CardContent className="divide-y divide-border pt-2">
            {problem && <p className="py-3 text-sm text-red-700" role="alert">{problem.message}</p>}
            {rules.isPending && <p className="py-3 text-sm text-muted-foreground">Loading rules…</p>}
            {rules.data?.length === 0 && <p className="py-3 text-sm text-muted-foreground">No rules: every edit asks for approval.</p>}
            {rules.data?.map((r) => (
              <div key={r.id} className="flex items-center gap-3 py-3" data-testid="rule">
                <RuleBadge decision={r.decision} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {title(r.docId)} · {r.section ?? "Whole document"}
                  </div>
                  {r.note && <div className="truncate text-xs text-muted-foreground">{r.note}</div>}
                </div>
                <Button size="xs" variant="ghost" onClick={() => remove.mutate(r.id)} disabled={remove.isPending && remove.variables === r.id} aria-label={`Delete the rule for ${r.section ?? "the whole document"}`}>
                  <Trash2 />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
        <NewRule />
      </main>
    </div>
  );
}
