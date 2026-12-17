/** Comment threads anchored to text, with the agent's live status and questions (from @agentos/react) under the comment that tagged it. */
import { AgentStatus, Questions, useAgentosEvents } from "@agentos/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, MessageSquare, PenLine, Quote } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api, MENTION, type Comment } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { Selection } from "./DocEditor";
import { MentionText, MentionTextarea } from "./Mention";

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

function CommentItem({ comment }: { comment: Comment }) {
  const isAgent = comment.authorId === "agent";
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
          <Questions target={`comment:${comment.id}`} />
          <AgentStatus about={`comment:${comment.id}`} />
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
    <Card data-testid="thread" data-thread={first.threadId}>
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
        <Questions target={`thread:${first.threadId}`} />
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
