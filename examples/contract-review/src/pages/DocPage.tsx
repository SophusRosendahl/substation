import { useAgentosEvents, useProposals } from "@agentos/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { RuleBadge } from "@/components/RuleBadge";
import { Sidebar } from "@/components/Sidebar";
import { Comments } from "@/components/Comments";
import { DocEditor, type Anchor, type Selection, type Suggestion } from "@/components/DocEditor";
import { Suggestions } from "@/components/Suggestions";
import { api, ProposeEditInput } from "@/lib/api";

/** One document with its tracked changes, comment threads and rule summary. Mounted once per document (see main.tsx). */
export function DocPage({ docId }: { docId: string }) {
  const qc = useQueryClient();
  const target = `doc:${docId}` as const;
  const rules = useQuery({ queryKey: ["rules"], queryFn: api.rules, select: (all) => all.filter((r) => r.docId === docId) });
  const doc = useQuery({ queryKey: ["doc", docId], queryFn: () => api.doc(docId) });
  const comments = useQuery({ queryKey: ["comments", docId], queryFn: () => api.comments(docId) });
  const { proposals, loading: proposalsLoading, error: proposalsError, approve, reject } = useProposals(target);
  const [selection, setSelection] = useState<Selection>({ anchor: null });

  // Everything about this document arrives here: accepted edits change it, and new comments
  // (any thread, including ones this page has not shown yet) and rule changes refer to it.
  const live = useAgentosEvents(target, (e) => {
    if (e.artifact === target && e.change === "updated") qc.invalidateQueries({ queryKey: ["doc", docId] });
    if (e.artifact.startsWith("comment:")) qc.invalidateQueries({ queryKey: ["comments", docId] });
    if (e.artifact.startsWith("rule:")) qc.invalidateQueries({ queryKey: ["rules"] });
  });

  // Newest first: where pending suggestions overlap, the document shows the latest.
  const suggestions = useMemo<Suggestion[]>(
    () =>
      proposals
        .filter((p) => p.status === "pending" && p.action === "propose_edit")
        .reverse()
        .flatMap((p) => {
          const input = ProposeEditInput.safeParse(p.input);
          return input.success ? input.data.edits.map((e) => ({ proposalId: p.id, find: e.find, replace: e.replace })) : [];
        }),
    [proposals],
  );
  const anchors = useMemo<Anchor[]>(() => {
    const saved = (comments.data ?? []).filter((c) => c.anchorBlockId && c.anchorText).map((c) => ({ blockId: c.anchorBlockId!, text: c.anchorText! }));
    // The text being commented on stays marked while the reader types in the sidebar.
    return selection.anchor ? [...saved, selection.anchor] : saved;
  }, [comments.data, selection.anchor]);

  return (
    <div className="grid min-h-screen grid-cols-[220px_minmax(0,1fr)_360px]">
      <Sidebar />
      <main className="mx-auto w-full max-w-3xl px-10 py-10">
        {doc.error && (
          <p className="rounded-md bg-red-50 p-3 text-sm text-red-700" role="alert">
            This document could not be loaded: {doc.error.message} Pick a document in the sidebar.
          </p>
        )}
        {live.error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700" role="alert">{live.error.message}</p>}
        {doc.isPending && <p className="text-sm text-muted-foreground">Loading the document…</p>}
        {doc.data && (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{doc.data.title}</h1>
            <Link to="/rules" className="mt-2 mb-6 flex flex-wrap items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="doc-rules">
              <ShieldCheck className="size-3.5" />
              {rules.error ? (
                <span className="text-red-700">Approval rules could not be loaded: {rules.error.message}</span>
              ) : rules.data?.length ? (
                rules.data.map((r) => (
                  <span key={r.id} className="flex items-center gap-1">
                    {r.section ?? "Whole document"}: <RuleBadge decision={r.decision} />
                  </span>
                ))
              ) : rules.data ? (
                <span>No approval rules: the agent's edits ask for approval unless you pick Edit directly</span>
              ) : null}
            </Link>
            <DocEditor doc={doc.data} suggestions={suggestions} anchors={anchors} onSelect={setSelection} />
          </>
        )}
      </main>
      <aside className="flex min-w-0 flex-col gap-3 border-l border-border bg-muted/40 p-4">
        {(proposalsLoading || comments.isPending) && <p className="text-xs text-muted-foreground" role="status">Loading suggestions and comments…</p>}
        <Suggestions docId={docId} proposals={proposals} error={proposalsError} approve={approve} reject={reject} />
        {comments.error && <p className="rounded-md bg-red-50 p-2 text-xs text-red-700 wrap-anywhere" role="alert">Comments could not be loaded: {comments.error.message}</p>}
        {doc.data && (
          <Comments
            docId={docId}
            comments={comments.data ?? []}
            selection={selection}
            onCreated={() => setSelection({ anchor: null })}
          />
        )}
      </aside>
    </div>
  );
}
