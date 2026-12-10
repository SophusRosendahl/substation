/** Comment threads anchored to text, with the agent's live status under the comment that tagged it. */
import type { ArtifactRef } from "@agentos/core";
import { useAgentosEvents, useApprovals, useRunStatus } from "@agentos/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, CircleHelp, Loader2, MessageSquare, Quote } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { api, type Comment } from "@/lib/api";
import type { Anchor } from "./DocEditor";

function useAddComment(docId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.addComment,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["comments", docId] }),
  });
}

/** The agent's open questions at `target`, with option buttons or a text box. Answering continues the work. */
function AgentQuestions({ target }: { target: ArtifactRef }) {
  const { pending, answer } = useApprovals(target);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const send = (id: string, value: { choice: string } | { text: string }) => {
    setError(null);
    answer(id, value).then(() => setText(""), (err: Error) => setError(err.message));
  };
  if (!pending.length) return null;
  return (
    <>
      {pending.map((a) => (
        <div key={a.id} className="my-2 rounded-md border border-amber-200 bg-amber-50 p-3" data-testid="agent-question">
          <div className="flex items-center gap-1.5 text-xs font-medium">
            <CircleHelp className="size-3.5" /> Agent asks
          </div>
          <p className="mt-1 text-sm">{a.question}</p>
          {a.options ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {a.options.map((option) => (
                <Button key={option} size="xs" variant="outline" onClick={() => send(a.id, { choice: option })}>
                  {option}
                </Button>
              ))}
            </div>
          ) : (
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) send(a.id, { text });
              }}
            >
              <Textarea className="min-h-9 bg-card" rows={1} placeholder="Your answer…" value={text} onChange={(e) => setText(e.target.value)} />
              <Button size="sm" type="submit">Answer</Button>
            </form>
          )}
          {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
        </div>
      ))}
    </>
  );
}

function AgentStatus({ commentId }: { commentId: string }) {
  const { run, active } = useRunStatus(`comment:${commentId}`);
  if (!run) return null;
  if (run.status === "awaiting_approval") {
    return (
      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground" data-testid="agent-status">
        <CircleHelp className="size-3" /> Waiting for your answer
      </div>
    );
  }
  if (active) {
    return (
      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground" data-testid="agent-status">
        <Loader2 className="size-3 animate-spin" />
        {run.progress ?? (run.status === "queued" ? "Agent is starting…" : "Agent is working…")}
      </div>
    );
  }
  const variant = run.status === "done" ? "success" : run.status === "needs_input" ? "warning" : "destructive";
  return (
    <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground" data-testid="agent-status">
      <Badge variant={variant}>{run.status.replace("_", " ")}</Badge>
      {run.status !== "done" && run.summary}
    </div>
  );
}

function CommentItem({ comment }: { comment: Comment }) {
  const isAgent = comment.authorId === "agent";
  return (
    <div className="py-2">
      <div className="flex items-center gap-1.5 text-xs font-medium">
        {isAgent ? <Bot className="size-3.5" /> : <MessageSquare className="size-3.5" />}
        {isAgent ? "Agent" : "Sam (Legal)"}
      </div>
      <p className="mt-1 text-sm whitespace-pre-wrap">{comment.body}</p>
      {!isAgent && /@agent\b/i.test(comment.body) && (
        <>
          <AgentStatus commentId={comment.id} />
          <AgentQuestions target={`comment:${comment.id}`} />
        </>
      )}
    </div>
  );
}

function Thread({ docId, comments }: { docId: string; comments: Comment[] }) {
  const first = comments[0]!;
  const qc = useQueryClient();
  const add = useAddComment(docId);
  const [reply, setReply] = useState("");
  // The agent's replies (and anyone else's) arrive as events on the thread.
  useAgentosEvents(`thread:${first.threadId}`, () => qc.invalidateQueries({ queryKey: ["comments", docId] }));

  return (
    <Card data-testid="thread">
      <CardContent className="pt-3">
        {first.anchorText && (
          <div className="mb-1 flex gap-1.5 border-l-2 border-amber-300 pl-2 text-xs text-muted-foreground">
            <Quote className="size-3 shrink-0" />
            <span className="line-clamp-2">{first.anchorText}</span>
          </div>
        )}
        <div className="divide-y divide-border">
          {comments.map((c) => (
            <CommentItem key={c.id} comment={c} />
          ))}
        </div>
        <AgentQuestions target={`thread:${first.threadId}`} />
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reply.trim()) return;
            add.mutate({ docId, threadId: first.threadId, body: reply }, { onSuccess: () => setReply("") });
          }}
        >
          <Textarea className="min-h-9" rows={1} placeholder="Reply… (@agent to ask the agent)" value={reply} onChange={(e) => setReply(e.target.value)} />
          <Button size="sm" type="submit" disabled={add.isPending}>Reply</Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function Comments({ docId, comments, selection, onCreated }: { docId: string; comments: Comment[]; selection: Anchor | null; onCreated: () => void }) {
  const add = useAddComment(docId);
  const [body, setBody] = useState("");
  const threads = new Map<string, Comment[]>();
  for (const c of comments) threads.set(c.threadId, [...(threads.get(c.threadId) ?? []), c]);

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardContent className="pt-3">
          {selection ? (
            <div className="mb-2 flex gap-1.5 border-l-2 border-amber-300 pl-2 text-xs text-muted-foreground">
              <Quote className="size-3 shrink-0" />
              <span className="line-clamp-3">{selection.text}</span>
            </div>
          ) : (
            <p className="mb-2 text-xs text-muted-foreground">Select text in the document to comment on it.</p>
          )}
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!selection || !body.trim()) return;
              add.mutate(
                { docId, body, anchorBlockId: selection.blockId, anchorText: selection.text },
                { onSuccess: () => { setBody(""); onCreated(); } },
              );
            }}
          >
            <Textarea
              data-testid="new-comment"
              placeholder="@agent align this with our liability cap in the playbook"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              disabled={!selection}
            />
            <Button type="submit" size="sm" disabled={!selection || !body.trim() || add.isPending}>Comment</Button>
          </form>
        </CardContent>
      </Card>
      {[...threads.values()].reverse().map((t) => (
        <Thread key={t[0]!.threadId} docId={docId} comments={t} />
      ))}
    </div>
  );
}
