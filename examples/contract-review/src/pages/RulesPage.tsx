/**
 * Approval rules: what happens to the agent's edits, per document or section.
 * The propose_edit policy reads them on every call, and the engine checks them
 * again when someone accepts a suggestion.
 */
import { useSubstationEvents } from "@substation/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { decisionLabel, RuleBadge } from "@/components/RuleBadge";
import { Sidebar } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api, type Rule } from "@/lib/api";

const field = "h-9 rounded-md border border-border bg-card px-2 text-sm";

/** Rule changes are recorded on the document they cover, so another tab's edits show up here live. */
function WatchRules({ docId }: { docId: string }) {
  const qc = useQueryClient();
  useSubstationEvents(`doc:${docId}`, (e) => e.artifact.startsWith("rule:") && qc.invalidateQueries({ queryKey: ["rules"] }));
  return null;
}

function NewRule() {
  const qc = useQueryClient();
  const docs = useQuery({ queryKey: ["docs"], queryFn: api.docs });
  const [docId, setDocId] = useState("contract");
  const [blockId, setBlockId] = useState("");
  const [decision, setDecision] = useState<Rule["decision"]>("propose");
  const [note, setNote] = useState("");
  const doc = useQuery({ queryKey: ["doc", docId], queryFn: () => api.doc(docId) });
  const add = useMutation({ mutationFn: api.setRule, onSuccess: () => (setNote(""), qc.invalidateQueries({ queryKey: ["rules"] })) });
  return (
    <form
      className="grid grid-cols-2 gap-3"
      onSubmit={(e) => (e.preventDefault(), add.mutate({ docId, decision, note, ...(blockId ? { blockId } : {}) }))}
    >
      <select className={field} aria-label="Document" value={docId} onChange={(e) => (setDocId(e.target.value), setBlockId(""))}>
        {docs.data?.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
      </select>
      <select className={field} aria-label="Applies to" value={blockId} onChange={(e) => setBlockId(e.target.value)}>
        <option value="">Whole document</option>
        {doc.data?.blocks.map((b) => <option key={b.id} value={b.id}>{b.text.slice(0, 48)}…</option>)}
      </select>
      <select className={field} aria-label="When the agent edits it" value={decision} onChange={(e) => setDecision(e.target.value as Rule["decision"])}>
        {Object.entries(decisionLabel).map(([d, label]) => <option key={d} value={d}>{label}</option>)}
      </select>
      <input className={field} aria-label="Note for the agent" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the agent, e.g. Indemnities need a lawyer" />
      <Button type="submit" size="sm" className="w-fit" disabled={add.isPending}>Save rule</Button>
      {add.error && <p className="text-xs text-red-700" role="alert">{add.error.message}</p>}
    </form>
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
            What happens when the agent edits a document or section. A section rule overrides the document rule; with no rule, edits ask for approval. Saving a rule
            replaces the one its scope has.
          </p>
        </div>
        {docs.data?.map((d) => <WatchRules key={d.id} docId={d.id} />)}
        <Card>
          <CardContent className="divide-y divide-border pt-2">
            {problem && <p className="py-3 text-sm text-red-700" role="alert">{problem.message}</p>}
            {rules.data?.length === 0 && <p className="py-3 text-sm text-muted-foreground">No rules: every edit asks for approval.</p>}
            {rules.data?.map((r) => (
              <div key={r.id} className="flex items-center gap-3 py-3" data-testid="rule">
                <RuleBadge decision={r.decision} />
                <div className="min-w-0 flex-1 truncate text-sm">
                  {title(r.docId)} · {r.section ?? "Whole document"}
                  {r.note && <span className="text-muted-foreground"> · {r.note}</span>}
                </div>
                <Button size="xs" variant="ghost" onClick={() => remove.mutate(r.id)} aria-label={`Delete the rule for ${r.section ?? "the whole document"}`}>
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
