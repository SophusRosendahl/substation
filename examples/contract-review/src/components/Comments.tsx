/** Comment threads anchored to text, with the agent's live status and questions under the comment that tagged it. */
import type { ApprovalRequest, ArtifactRef } from "@agentos/core";
import { useAgentosEvents, useApprovals, useRunStatus } from "@agentos/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, CircleHelp, ListTree, Loader2, MessageSquare, Quote } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { api, MENTION, type Comment } from "@/lib/api";
import type { Selection } from "./DocEditor";
import { RunTimeline } from "./RunTimeline";

function useAddComment(docId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.addComment,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["comments", docId] }),
  });
}

/** Ctrl+Enter (Cmd+Enter on a Mac) sends the form; Enter alone adds a line. */
function submitOnModEnter(e: KeyboardEvent<HTMLTextAreaElement>) {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

type Answer = { choice: string } | { text: string };

/** One open question, with its own draft and error. Answering continues the work. */
function OpenQuestion({ request: a, answer }: { request: ApprovalRequest; answer: (id: string, value: Answer) => Promise<unknown> }) {
  const [text, setText] = useState("");
  // In flight, and after success until the question shows as answered: a second answer would only get a 409.
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = (value: Answer) => {
    setBusy(true);
    setError(null);
    answer(a.id, value).catch((err: Error) => {
      setError(err.message);
      setBusy(false);
    });
  };
  return (
    <div className="my-2 rounded-md border border-amber-200 bg-amber-50 p-3" data-testid="agent-question" data-status={a.status}>
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <CircleHelp className="size-3.5" /> Agent asks
      </div>
      <p className="mt-1 text-sm wrap-anywhere">{a.question}</p>
      {a.options ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {a.options.map((option) => (
            <Button key={option} size="xs" variant="outline" disabled={busy} onClick={() => send({ choice: option })}>
              {option}
            </Button>
          ))}
        </div>
      ) : (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) send({ text });
          }}
        >
          <Textarea className="min-h-9 bg-card" rows={1} aria-label="Your answer to the agent" placeholder="Your answer…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={submitOnModEnter} />
          <Button size="sm" type="submit" disabled={busy || !text.trim()}>Answer</Button>
        </form>
      )}
      {error && <p className="mt-1 text-xs text-red-700 wrap-anywhere" role="alert">{error}</p>}
    </div>
  );
}

/** The agent's questions at `target`: open ones to answer, and answered or expired ones as a record of the exchange. */
function AgentQuestions({ target }: { target: ArtifactRef }) {
  const { all, error, answer } = useApprovals(target);
  if (error) return <p className="mt-2 text-xs text-red-700 wrap-anywhere" role="alert">The agent's questions could not be loaded: {error.message}</p>;
  return all.map((a) =>
    a.status === "pending" ? (
      <OpenQuestion key={a.id} request={a} answer={answer} />
    ) : (
      <div key={a.id} className="my-2 rounded-md border border-border bg-card p-3" data-testid="agent-question" data-status={a.status}>
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <CircleHelp className="size-3.5" /> Agent asked
        </div>
        <p className="mt-1 text-sm wrap-anywhere">{a.question}</p>
        {a.status === "answered" ? (
          <p className="mt-1 text-sm wrap-anywhere" data-testid="agent-question-answer">
            <span className="font-medium">{a.answer?.by.name ?? a.answer?.by.id}:</span> {[a.answer?.choice, a.answer?.text].filter(Boolean).join(". ")}
          </p>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">Closed without an answer. Reply with @agent to pick this up again.</p>
        )}
      </div>
    ),
  );
}

function AgentStatus({ commentId }: { commentId: string }) {
  const { run, active, error } = useRunStatus(`comment:${commentId}`);
  const [open, setOpen] = useState(false);
  if (error) return <p className="mt-2 text-xs text-red-700 wrap-anywhere" role="alert">The agent's status could not be loaded: {error.message}</p>;
  if (!run) return null;
  let status;
  if (run.status === "awaiting_approval") {
    status = (
      <div className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="agent-status">
        <CircleHelp className="size-3" /> Waiting for your answer
      </div>
    );
  } else if (active) {
    status = (
      <div className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="agent-status" role="status">
        <Loader2 className="size-3 animate-spin" />
        {run.progress ?? (run.status === "queued" ? "Agent is starting…" : "Agent is working…")}
      </div>
    );
  } else {
    const variant = run.status === "done" ? "success" : run.status === "needs_input" ? "warning" : "destructive";
    status = (
      <div className="flex items-center gap-2 text-xs text-muted-foreground wrap-anywhere" data-testid="agent-status">
        <Badge variant={variant}>{run.status.replace("_", " ")}</Badge>
        {run.status !== "done" && run.summary}
      </div>
    );
  }
  return (
    <div className="mt-2">
      <div className="flex items-start justify-between gap-2">
        {status}
        <button
          type="button"
          className="flex shrink-0 items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          data-testid="run-steps-toggle"
        >
          <ListTree className="size-3" /> {open ? "Hide steps" : "Steps"}
        </button>
      </div>
      {open && <RunTimeline runId={run.id} />}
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
      <p className="mt-1 text-sm whitespace-pre-wrap wrap-anywhere">{comment.body}</p>
      {!isAgent && MENTION.test(comment.body) && (
        <>
          <AgentQuestions target={`comment:${comment.id}`} />
          <AgentStatus commentId={comment.id} />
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
  // The agent's replies arrive as events on the thread; people's comments arrive on the document (DocPage).
  useAgentosEvents(`thread:${first.threadId}`, () => qc.invalidateQueries({ queryKey: ["comments", docId] }));

  return (
    <Card data-testid="thread">
      <CardContent className="pt-3">
        {first.anchorText && (
          <div className="mb-1 flex gap-1.5 border-l-2 border-amber-300 pl-2 text-xs text-muted-foreground">
            <Quote className="size-3 shrink-0" />
            <span className="line-clamp-2 wrap-anywhere">{first.anchorText}</span>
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
          <Textarea className="min-h-9" rows={1} aria-label="Reply to this thread" placeholder="Reply or @agent…" value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={submitOnModEnter} />
          <Button size="sm" type="submit" disabled={add.isPending}>Reply</Button>
        </form>
        {add.error && <p className="mt-1 text-xs text-red-700 wrap-anywhere" role="alert">Your reply was not posted: {add.error.message}</p>}
      </CardContent>
    </Card>
  );
}

export function Comments({ docId, comments, selection, onCreated }: { docId: string; comments: Comment[]; selection: Selection; onCreated: () => void }) {
  const add = useAddComment(docId);
  const [body, setBody] = useState("");
  const { anchor } = selection;
  const threads = new Map<string, Comment[]>();
  for (const c of comments) threads.set(c.threadId, [...(threads.get(c.threadId) ?? []), c]);

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardContent className="pt-3">
          {anchor ? (
            <div className="mb-2 flex gap-1.5 border-l-2 border-amber-300 pl-2 text-xs text-muted-foreground">
              <Quote className="size-3 shrink-0" />
              <span className="line-clamp-3 wrap-anywhere" data-testid="selection-quote">{anchor.text}</span>
            </div>
          ) : (
            <p className="mb-2 text-xs text-muted-foreground">{selection.problem ?? "Select text in the document to comment on it."}</p>
          )}
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!anchor || !body.trim()) return;
              add.mutate(
                { docId, body, anchorBlockId: anchor.blockId, anchorText: anchor.text },
                { onSuccess: () => { setBody(""); onCreated(); } },
              );
            }}
          >
            <Textarea
              data-testid="new-comment"
              aria-label="Comment on the selected text (Ctrl+Enter sends)"
              placeholder="@agent align this with our liability cap in the playbook"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={submitOnModEnter}
              disabled={!anchor}
            />
            <Button type="submit" size="sm" disabled={!anchor || !body.trim() || add.isPending}>Comment</Button>
          </form>
          {add.error && <p className="mt-2 text-xs text-red-700 wrap-anywhere" role="alert">Your comment was not posted: {add.error.message}</p>}
        </CardContent>
      </Card>
      {[...threads.values()].reverse().map((t) => (
        <Thread key={t[0]!.threadId} docId={docId} comments={t} />
      ))}
    </div>
  );
}
