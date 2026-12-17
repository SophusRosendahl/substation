import { Proposals, TextChange, TextDocument, useAgentosEvents, useProposals, type TextSelection, type TextSuggestion } from "@agentos/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Comments } from "@/components/Comments";
import { RuleBadge } from "@/components/RuleBadge";
import { Sidebar } from "@/components/Sidebar";
import { api, ProposeEditInput } from "@/lib/api";

const editsOf = (input: unknown) => ProposeEditInput.safeParse(input).data?.edits ?? [];

/** One document: its text with the agent's pending edits as tracked changes, the edits to accept or reject, and comment threads. */
export function DocPage({ docId }: { docId: string }) {
  const qc = useQueryClient();
  const target = `doc:${docId}` as const;
  const doc = useQuery({ queryKey: ["doc", docId], queryFn: () => api.doc(docId) });
  const comments = useQuery({ queryKey: ["comments", docId], queryFn: () => api.comments(docId) });
  const rules = useQuery({ queryKey: ["rules"], queryFn: api.rules, select: (all) => all.filter((r) => r.docId === docId) });
  const { proposals } = useProposals(target);
  const [selection, setSelection] = useState<TextSelection>({ at: null });

  // Accepted edits change the document; comments (any thread) and rule changes are recorded on it.
  const live = useAgentosEvents(target, (e) => {
    if (e.artifact === target) qc.invalidateQueries({ queryKey: ["doc", docId] });
    if (e.artifact.startsWith("comment:")) qc.invalidateQueries({ queryKey: ["comments", docId] });
    if (e.artifact.startsWith("rule:")) qc.invalidateQueries({ queryKey: ["rules"] });
  });

  // Newest first: where pending edits overlap, the document shows the latest.
  const suggestions: TextSuggestion[] = proposals
    .filter((p) => p.status === "pending" && p.action === "propose_edit")
    .reverse()
    .flatMap((p) => editsOf(p.input).map((e) => ({ proposal: p.id, find: e.find, replace: e.replace })));
  const highlights = (comments.data ?? []).flatMap((c) => (c.anchorBlockId && c.anchorText ? [{ block: c.anchorBlockId, quote: c.anchorText }] : []));
  // The text being commented on stays marked while the reader types in the sidebar.
  if (selection.at) highlights.push(selection.at);
  const problem = doc.error ?? comments.error ?? live.error;

  return (
    <div className="grid min-h-screen grid-cols-[220px_minmax(0,1fr)_360px]">
      <Sidebar />
      <main className="mx-auto w-full max-w-3xl px-10 py-10">
        {problem && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700" role="alert">{problem.message}</p>}
        {doc.data && (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{doc.data.title}</h1>
            <Link to="/rules" className="mt-2 mb-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="doc-rules">
              Approval rules:
              {rules.data?.length
                ? rules.data.map((r) => <span key={r.id}>{r.section ?? "Whole document"} <RuleBadge decision={r.decision} /></span>)
                : " none, so edits ask for approval unless the comment says to edit directly"}
            </Link>
            <TextDocument
              blocks={doc.data.blocks}
              suggestions={suggestions}
              highlights={highlights}
              onSelect={setSelection}
              label={`${doc.data.title}. Select text, then comment on it in the sidebar.`}
            />
          </>
        )}
      </main>
      <aside className="flex min-w-0 flex-col gap-3 border-l border-border bg-muted/40 p-4">
        <Proposals
          target={target}
          tool="propose_edit"
          render={(call) => editsOf(call.input).map((e, i) => <TextChange key={i} find={e.find} replace={e.replace} note={call.status === "pending" && e.rationale} />)}
        />
        <Comments docId={docId} comments={comments.data ?? []} selection={selection} onPosted={() => setSelection({ at: null })} />
      </aside>
    </div>
  );
}
