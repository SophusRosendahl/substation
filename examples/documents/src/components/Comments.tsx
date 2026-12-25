/** Comment threads anchored to quotes, with the agent's work (from @substation-ai/react) under each comment that tags it. */
import { MentionText, MentionTextarea, Questions, mentionsAgent, type ArtifactRef, type TextQuote } from "@substation-ai/react";
import { nameOf } from "@substation-ai/kits";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Comment } from "@/lib/api";

/** A new comment on a quote (`at`), on the whole document, or a reply in `threadId`. */
export function CommentForm({ docId, threadId, at, autoFocus, onPosted, onCancel }: { docId: string; threadId?: string; at?: TextQuote; autoFocus?: boolean; onPosted?: () => void; onCancel?: () => void }) {
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const [editDirectly, setEditDirectly] = useState(false);
  const add = useMutation({
    mutationFn: api.addComment,
    onSuccess: () => (setBody(""), qc.invalidateQueries({ queryKey: ["comments", docId] }), onPosted?.()),
  });
  const mode = editDirectly ? ("edit" as const) : ("suggest" as const);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!body.trim()) return;
        const where = threadId ? { threadId } : at ? { anchorBlockId: at.block, anchorText: at.quote, mode } : { mode };
        add.mutate({ docId, body, ...where });
      }}
      onKeyDown={(e) => e.key === "Escape" && onCancel?.()}
    >
      <MentionTextarea
        className={threadId ? "min-h-9" : "min-h-16"}
        aria-label={threadId ? "Reply to this thread" : at ? "Comment on the selected text (Ctrl+Enter sends)" : "Comment on the document (Ctrl+Enter sends)"}
        placeholder={threadId ? "Reply, or @agent…" : "Write a comment. Type @agent to ask the agent."}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        autoFocus={autoFocus}
        data-testid={threadId ? "reply-input" : "comment-input"}
      />
      {!threadId && mentionsAgent(body) && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={editDirectly} onChange={(e) => setEditDirectly(e.target.checked)} data-testid="mode-edit" />
          Let the agent edit directly, without asking
        </label>
      )}
      <div className="flex gap-2">
        <button className="btn flex-1" type="submit" disabled={!body.trim() || add.isPending}>{threadId ? "Reply" : "Comment"}</button>
        {onCancel && <button className="btn-ghost h-8" type="button" onClick={onCancel}>Cancel</button>}
      </div>
      {add.error && <p className="text-xs text-red-700 wrap-anywhere" role="alert">Not posted: {add.error.message}</p>}
    </form>
  );
}

function Thread({ docId, comments }: { docId: string; comments: Comment[] }) {
  const first = comments[0]!;
  const thread: ArtifactRef = `thread:${first.threadId}`;
  const people = useQuery({ queryKey: ["people"], queryFn: api.people });
  return (
    <div className="card flex flex-col gap-3 p-4 pt-3" data-testid="thread" data-substation-artifact={thread} tabIndex={-1}>
      <p className="line-clamp-2 border-l-2 border-amber-300 pl-2 text-xs text-muted-foreground">{first.anchorText ?? "On the whole document"}</p>
      {comments.map((c) => (
        <div key={c.id}>
          <div className="text-xs font-medium">
            {nameOf(people.data ?? [], c.authorId)}
            {c.mode === "edit" && c.id === c.threadId && <span className="font-normal text-muted-foreground"> · edit directly</span>}
          </div>
          <MentionText text={c.body} className="mt-1 text-sm" {...(c.authorId !== "agent" ? { about: `comment:${c.id}` as const } : {})} />
        </div>
      ))}
      <Questions target={thread} />
      <CommentForm docId={docId} threadId={first.threadId} />
    </div>
  );
}

export function Comments({ docId, comments }: { docId: string; comments: Comment[] }) {
  const threads = new Map<string, Comment[]>();
  for (const c of comments) threads.set(c.threadId, [...(threads.get(c.threadId) ?? []), c]);
  return (
    <>
      <div className="card flex flex-col gap-2 p-4 pt-3" data-guide="doc-comment">
        <p className="text-xs text-muted-foreground">
          To comment on a passage, highlight it and <span className="font-medium text-foreground">right-click</span>. Or comment on the whole document:
        </p>
        <CommentForm docId={docId} />
      </div>
      {[...threads.values()].reverse().map((t) => (
        <Thread key={t[0]!.threadId} docId={docId} comments={t} />
      ))}
    </>
  );
}
