/** Comment threads anchored to quotes, with the agent's work (from @agentos/react) under each comment that tags it. */
import { mentionsAgent, type ArtifactRef } from "@agentos/core";
import { AgentStatus, MentionText, MentionTextarea, Questions, useAgentosEvents, type TextQuote, type TextSelection } from "@agentos/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api, type Comment } from "@/lib/api";

/** A new comment on the selected quote, or a reply in `threadId`. */
function CommentForm({ docId, threadId, at, onPosted }: { docId: string; threadId?: string; at?: TextQuote | null; onPosted?: () => void }) {
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const [editDirectly, setEditDirectly] = useState(false);
  const add = useMutation({
    mutationFn: api.addComment,
    onSuccess: () => (setBody(""), qc.invalidateQueries({ queryKey: ["comments", docId] }), onPosted?.()),
  });
  const ready = body.trim() && (threadId || at);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        const where = threadId ? { threadId } : { anchorBlockId: at!.block, anchorText: at!.quote, mode: editDirectly ? ("edit" as const) : ("suggest" as const) };
        add.mutate({ docId, body, ...where });
      }}
    >
      <MentionTextarea
        className={threadId ? "min-h-9" : "min-h-16"}
        aria-label={threadId ? "Reply to this thread" : "Comment on the selected text (Ctrl+Enter sends)"}
        placeholder={threadId ? "Reply or @agent…" : "@agent align this with our liability cap in the playbook"}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        disabled={!threadId && !at}
      />
      {!threadId && mentionsAgent(body) && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={editDirectly} onChange={(e) => setEditDirectly(e.target.checked)} data-testid="mode-edit" />
          Let the agent edit directly (approval rules still apply)
        </label>
      )}
      <Button size="sm" type="submit" disabled={!ready || add.isPending}>{threadId ? "Reply" : "Comment"}</Button>
      {add.error && <p className="text-xs text-red-700 wrap-anywhere" role="alert">Not posted: {add.error.message}</p>}
    </form>
  );
}

function Thread({ docId, comments }: { docId: string; comments: Comment[] }) {
  const first = comments[0]!;
  const thread: ArtifactRef = `thread:${first.threadId}`;
  const qc = useQueryClient();
  // The agent's replies arrive as events on the thread; people's comments arrive on the document (DocPage).
  useAgentosEvents(thread, () => qc.invalidateQueries({ queryKey: ["comments", docId] }));
  return (
    <Card data-testid="thread" data-agentos-artifact={thread} tabIndex={-1}>
      <CardContent className="flex flex-col gap-3 pt-3">
        {first.anchorText && <p className="line-clamp-2 border-l-2 border-amber-300 pl-2 text-xs text-muted-foreground">{first.anchorText}</p>}
        {comments.map((c) => (
          <div key={c.id}>
            <div className="text-xs font-medium">
              {c.authorId === "agent" ? "Agent" : "Sam (Legal)"}
              {c.mode === "edit" && c.id === c.threadId && <span className="font-normal text-muted-foreground"> · edit directly</span>}
            </div>
            <MentionText text={c.body} className="mt-1 text-sm" />
            {c.authorId !== "agent" && mentionsAgent(c.body) && <AgentStatus about={`comment:${c.id}`} />}
          </div>
        ))}
        <Questions target={thread} />
        <CommentForm docId={docId} threadId={first.threadId} />
      </CardContent>
    </Card>
  );
}

export function Comments({ docId, comments, selection, onPosted }: { docId: string; comments: Comment[]; selection: TextSelection; onPosted: () => void }) {
  const threads = new Map<string, Comment[]>();
  for (const c of comments) threads.set(c.threadId, [...(threads.get(c.threadId) ?? []), c]);
  return (
    <>
      <Card>
        <CardContent className="flex flex-col gap-2 pt-3">
          <p className="line-clamp-3 text-xs text-muted-foreground" data-testid="selection-quote">
            {selection.at ? `“${selection.at.quote}”` : (selection.problem ?? "Select text in the document to comment on it.")}
          </p>
          <CommentForm docId={docId} at={selection.at} onPosted={onPosted} />
        </CardContent>
      </Card>
      {[...threads.values()].reverse().map((t) => (
        <Thread key={t[0]!.threadId} docId={docId} comments={t} />
      ))}
    </>
  );
}
