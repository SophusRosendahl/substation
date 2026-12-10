import { useAgentosEvents, useProposals } from "@agentos/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { RuleBadge } from "@/components/RuleBadge";
import { Sidebar } from "@/components/Sidebar";
import { Comments } from "@/components/Comments";
import { DocEditor, type Anchor, type Suggestion } from "@/components/DocEditor";
import { Suggestions } from "@/components/Suggestions";
import { api, ProposeEditInput } from "@/lib/api";

export function DocPage() {
  const { docId = "contract" } = useParams();
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ["rules"], queryFn: api.rules, select: (all) => all.filter((r) => r.docId === docId) });
  const doc = useQuery({ queryKey: ["doc", docId], queryFn: () => api.doc(docId) });
  const comments = useQuery({ queryKey: ["comments", docId], queryFn: () => api.comments(docId) });
  const { proposals, approve, reject } = useProposals(`doc:${docId}`);
  const [selection, setSelection] = useState<Anchor | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Accepted proposals change the document: refetch it when the engine says so.
  useAgentosEvents(`doc:${docId}`, (e) => {
    if (e.artifact === `doc:${docId}` && e.change === "updated") qc.invalidateQueries({ queryKey: ["doc", docId] });
  });

  const suggestions = useMemo<Suggestion[]>(
    () =>
      proposals
        .filter((p) => p.status === "pending" && p.action === "propose_edit")
        .flatMap((p) => {
          const input = ProposeEditInput.safeParse(p.input);
          return input.success ? input.data.edits.map((e) => ({ proposalId: p.id, find: e.find, replace: e.replace })) : [];
        }),
    [proposals],
  );
  const anchors = useMemo<Anchor[]>(
    () => (comments.data ?? []).filter((c) => c.anchorBlockId && c.anchorText).map((c) => ({ blockId: c.anchorBlockId!, text: c.anchorText! })),
    [comments.data],
  );

  const act = (fn: Promise<unknown>) => {
    setError(null);
    fn.catch((err: Error) => setError(err.message));
  };

  return (
    <div className="grid min-h-screen grid-cols-[220px_1fr_360px]">
      <Sidebar />
      <main className="mx-auto w-full max-w-3xl px-10 py-10">
        {doc.data && (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{doc.data.title}</h1>
            <Link to="/rules" className="mt-2 mb-6 flex flex-wrap items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="doc-rules">
              <ShieldCheck className="size-3.5" />
              {rules.data?.length ? (
                rules.data.map((r) => (
                  <span key={r.id} className="flex items-center gap-1">
                    {r.section ?? "Whole document"}: <RuleBadge decision={r.decision} />
                  </span>
                ))
              ) : (
                <span>No approval rules: the agent's edits ask for approval</span>
              )}
            </Link>
            <DocEditor doc={doc.data} suggestions={suggestions} anchors={anchors} onSelect={setSelection} />
          </>
        )}
      </main>
      <aside className="flex flex-col gap-3 border-l border-border bg-muted/40 p-4">
        {error && <div className="rounded-md bg-red-50 p-2 text-xs text-red-700">{error}</div>}
        <Suggestions docId={docId} proposals={proposals} onAccept={(id) => act(approve(id))} onReject={(id) => act(reject(id))} />
        <Comments docId={docId} comments={comments.data ?? []} selection={selection} onCreated={() => setSelection(null)} />
      </aside>
    </div>
  );
}
