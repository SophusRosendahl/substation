import { EditProposals, TextDocument, useSubstationEvents, useTextSuggestions, type TextSelection } from "@substation-ai/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { CommentMenu, type MenuState } from "@/components/CommentMenu";
import { Comments } from "@/components/Comments";
import { Guide } from "@/components/Guide";
import { Sidebar } from "@/components/Sidebar";
import { api } from "@/lib/api";

/** The document: its text with the agent's pending edits as tracked changes, the edits to accept or reject, and comment threads. */
export function DocPage({ docId }: { docId: string }) {
  const qc = useQueryClient();
  const target = `doc:${docId}` as const;
  const doc = useQuery({ queryKey: ["doc", docId], queryFn: () => api.doc(docId) });
  const comments = useQuery({ queryKey: ["comments", docId], queryFn: () => api.comments(docId) });
  const suggestions = useTextSuggestions(target);
  const [selection, setSelection] = useState<TextSelection>({ at: null });
  const [menu, setMenu] = useState<MenuState>(null);

  // Accepted edits change the document; comments and the agent's replies are recorded on it.
  const live = useSubstationEvents(target, (e) => {
    if (e.artifact === target) qc.invalidateQueries({ queryKey: ["doc", docId] });
    if (e.artifact.startsWith("comment:") || e.artifact.startsWith("thread:")) qc.invalidateQueries({ queryKey: ["comments", docId] });
  });

  const highlights = (comments.data ?? []).flatMap((c) => (c.anchorBlockId && c.anchorText ? [{ block: c.anchorBlockId, quote: c.anchorText }] : []));
  // The passage being commented on stays marked while the reader writes.
  if (menu) highlights.push(menu.at);
  const problem = doc.error ?? comments.error ?? live.error;

  return (
    <div className="grid min-h-screen grid-cols-[300px_minmax(0,1fr)_360px]">
      <Sidebar />
      <main
        className="mx-auto w-full max-w-3xl px-10 py-10"
        onContextMenu={(e) => {
          // Right-click on highlighted text: our menu instead of the browser's.
          if (!selection.at) return;
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY, at: selection.at, composing: false });
        }}
      >
        {problem && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700" role="alert">{problem.message}</p>}
        {doc.data && (
          <>
            <h1 className="mb-1 text-2xl font-semibold tracking-tight">{doc.data.title}</h1>
            <p className="mb-6 text-xs text-muted-foreground">Highlight text and right-click to comment. Tag @agent to ask the agent.</p>
            {selection.problem && <p className="mb-3 text-xs text-amber-700" role="status">{selection.problem}</p>}
            <TextDocument
              blocks={doc.data.blocks}
              suggestions={suggestions}
              highlights={highlights}
              onSelect={setSelection}
              label={`${doc.data.title}. Highlight text, then right-click to comment on it.`}
            />
          </>
        )}
      </main>
      <aside className="flex min-w-0 flex-col gap-3 border-l border-border bg-muted/40 p-4">
        <EditProposals target={target} />
        <Comments docId={docId} comments={comments.data ?? []} />
      </aside>
      <CommentMenu docId={docId} menu={menu} onChange={setMenu} />
      {comments.data && <Guide comments={comments.data} />}
    </div>
  );
}
