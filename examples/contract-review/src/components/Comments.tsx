/** Comment threads anchored to text, with the agent's live status and questions under the comment that tagged it. */
import type { ApprovalRequest, ArtifactRef } from "@agentos/core";
import { useAgentosEvents, useApprovals, useProposals, useRunStatus } from "@agentos/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Bot, CircleHelp, ListTree, MessageSquare, PenLine, Quote, Sparkles } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { api, MENTION, type Comment } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { Selection } from "./DocEditor";
import { MentionText, MentionTextarea } from "./Mention";
import { RunTimeline } from "./RunTimeline";

function useAddComment(docId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.addComment,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["comments", docId] }),
  });
}

/** Ctrl+Enter (Cmd+Enter on a Mac) sends the form; Enter alone adds a line. */
export function submitOnModEnter(e: KeyboardEvent<HTMLTextAreaElement>) {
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
export function AgentQuestions({ target }: { target: ArtifactRef }) {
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

/** While the agent works: a box with a live progress line, so it is clear something is happening. */
function AgentThinking({ text, steps }: { text: string; steps: ReactNode }) {
  return (
    <div className="agent-thinking rounded-md border border-blue-200 bg-blue-50 p-2.5" data-testid="agent-status" role="status">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-blue-900">
          <Sparkles className="size-3.5 thinking-pulse" />
          <span className="thinking-shimmer">Agent is thinking</span>
          <span className="thinking-dots" aria-hidden><i /><i /><i /></span>
        </div>
        {steps}
      </div>
      <p className="mt-1 text-xs text-blue-900/80 wrap-anywhere">{text}</p>
    </div>
  );
}

/** Scrolls to a suggestion card and flashes it. */
function reviewSuggestion(id: string) {
  const card = document.querySelector<HTMLElement>(`[data-proposal-id="${CSS.escape(id)}"]`);
  if (!card) return;
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.focus({ preventScroll: true });
  card.classList.remove("flash");
  void card.offsetWidth; // restart the animation
  card.classList.add("flash");
}

/** The run started by `about` (the comment that tagged the agent): thinking box while it works, then its outcome and steps. */
export function AgentStatus({ about, suggestionFor }: { about: ArtifactRef; suggestionFor?: (runId: string) => string | undefined }) {
  const { run, active, error } = useRunStatus(about);
  const [open, setOpen] = useState(false);
  if (error) return <p className="mt-2 text-xs text-red-700 wrap-anywhere" role="alert">The agent's status could not be loaded: {error.message}</p>;
  if (!run) return null;
  const steps = (
    <button
      type="button"
      className="flex shrink-0 items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-expanded={open}
      onClick={() => setOpen((o) => !o)}
      data-testid="run-steps-toggle"
    >
      <ListTree className="size-3" /> {open ? "Hide steps" : "Steps"}
    </button>
  );
  let status;
  if (run.status === "awaiting_approval") {
    status = (
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="agent-status">
          <CircleHelp className="size-3" /> Waiting for your answer
        </div>
        {steps}
      </div>
    );
  } else if (active) {
    status = <AgentThinking text={run.progress ?? (run.status === "queued" ? "Starting…" : "Reading the request…")} steps={steps} />;
  } else {
    const variant = run.status === "done" ? "success" : run.status === "needs_input" ? "warning" : "destructive";
    const suggestion = suggestionFor?.(run.id);
    status = (
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground wrap-anywhere" data-testid="agent-status">
          <Badge variant={variant} className="whitespace-nowrap">{run.status.replace("_", " ")}</Badge>
          {run.status !== "done" && run.summary}
          {suggestion && (
            <button
              type="button"
              className="flex items-center gap-1 rounded font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => reviewSuggestion(suggestion)}
              data-testid="review-suggestion"
            >
              Review suggestion <ArrowRight className="size-3" />
            </button>
          )}
        </div>
        {steps}
      </div>
    );
  }
  return (
    <div className="mt-2">
      {status}
      {open && <RunTimeline runId={run.id} />}
    </div>
  );
}

function CommentItem({ comment, docId }: { comment: Comment; docId: string }) {
  const isAgent = comment.authorId === "agent";
  const { proposals } = useProposals(`doc:${docId}`);
  const suggestionFor = (runId: string) => proposals.find((p) => p.run === runId && p.status === "pending")?.id;
  return (
    <div className="py-2">
      <div className="flex items-center gap-1.5 text-xs font-medium">
        {isAgent ? <Bot className="size-3.5" /> : <MessageSquare className="size-3.5" />}
        {isAgent ? "Agent" : "Sam (Legal)"}
        {!isAgent && comment.mode === "edit" && comment.id === comment.threadId && (
          <span className="ml-auto flex items-center gap-1 font-normal text-muted-foreground" data-testid="thread-mode-edit">
            <PenLine className="size-3" /> Edit directly
          </span>
        )}
      </div>
      <MentionText text={comment.body} className="mt-1 text-sm whitespace-pre-wrap wrap-anywhere" />
      {!isAgent && MENTION.test(comment.body) && (
        <>
          <AgentQuestions target={`comment:${comment.id}`} />
          <AgentStatus about={`comment:${comment.id}`} suggestionFor={suggestionFor} />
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
            <CommentItem key={c.id} comment={c} docId={docId} />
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
          <MentionTextarea className="min-h-9 flex-1" rows={1} aria-label="Reply to this thread" placeholder="Reply or @agent…" value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={submitOnModEnter} />
          <Button size="sm" type="submit" disabled={add.isPending}>Reply</Button>
        </form>
        {add.error && <p className="mt-1 text-xs text-red-700 wrap-anywhere" role="alert">Your reply was not posted: {add.error.message}</p>}
      </CardContent>
    </Card>
  );
}

const MODES = [
  { value: "suggest", label: "Suggest edits", hint: "Tracked changes you accept" },
  { value: "edit", label: "Edit directly", hint: "No approval needed" },
] as const;

/** How the agent's edits should land. Approval rules still win: a section set to Ask for approval or Never allow stays so. */
function ModePicker({ mode, onChange }: { mode: "suggest" | "edit"; onChange: (mode: "suggest" | "edit") => void }) {
  return (
    <div role="radiogroup" aria-label="How the agent's edits land" className="grid grid-cols-2 gap-1 rounded-md bg-muted p-1" data-testid="mode-picker">
      {MODES.map((m) => (
        <button
          key={m.value}
          type="button"
          role="radio"
          aria-checked={mode === m.value}
          onClick={() => onChange(m.value)}
          data-testid={`mode-${m.value}`}
          className={cn(
            "rounded px-2 py-1 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            mode === m.value ? "bg-card font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {m.label}
          <span className="block text-[10px] font-normal text-muted-foreground">{m.hint}</span>
        </button>
      ))}
    </div>
  );
}

export function Comments({ docId, comments, selection, onCreated }: { docId: string; comments: Comment[]; selection: Selection; onCreated: () => void }) {
  const add = useAddComment(docId);
  const [body, setBody] = useState("");
  const [mode, setMode] = useState<"suggest" | "edit">("suggest");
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
                { docId, body, anchorBlockId: anchor.blockId, anchorText: anchor.text, mode },
                { onSuccess: () => { setBody(""); onCreated(); } },
              );
            }}
          >
            <MentionTextarea
              className="min-h-16"
              data-testid="new-comment"
              aria-label="Comment on the selected text (Ctrl+Enter sends)"
              placeholder="@agent align this with our liability cap in the playbook"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={submitOnModEnter}
              disabled={!anchor}
            />
            {MENTION.test(body) && <ModePicker mode={mode} onChange={setMode} />}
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
