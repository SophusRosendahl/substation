/**
 * The deal's tickets: a list, and the open ticket with its follow-ups and
 * activity. Tag @agent in a ticket's comment to hand work over (it updates
 * the ticket as it goes) or to have it create follow-ups assigned to people.
 */
import { useAgentosEvents } from "@agentos/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, Bot, CheckCircle2, Circle, CircleDashed, CircleDot, CornerDownRight, FileText, MessageSquare, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AgentQuestions, AgentStatus, submitOnModEnter } from "@/components/Comments";
import { MentionText, MentionTextarea } from "@/components/Mention";
import { Sidebar } from "@/components/Sidebar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api, MENTION, STATUS_NAMES, type Activity, type Person, type Task, type TaskStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

const ME = "u_demo";
const ORDER: TaskStatus[] = ["todo", "in_progress", "in_review", "done"];
const STATUS_ICON: Record<TaskStatus, ReactNode> = {
  todo: <Circle className="size-3.5 text-muted-foreground" />,
  in_progress: <CircleDashed className="size-3.5 text-blue-600" />,
  in_review: <CircleDot className="size-3.5 text-amber-600" />,
  done: <CheckCircle2 className="size-3.5 text-emerald-600" />,
};
const selectClass = "h-8 rounded-md border border-border bg-card px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function nameOf(people: Person[], id: string | undefined) {
  if (id === "agent") return "Agent";
  return people.find((p) => p.id === id)?.name ?? id ?? "Unassigned";
}

/** A person's initials, or a robot for the agent. */
function Assignee({ id, people }: { id?: string; people: Person[] }) {
  if (!id) return <span className="text-xs text-muted-foreground">Unassigned</span>;
  if (id === "agent") return <span className="flex items-center gap-1 text-xs text-blue-700"><Bot className="size-3.5" /> Agent</span>;
  const name = nameOf(people, id);
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title={name}>
      <span className="flex size-5 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-foreground">{name.slice(0, 1)}</span>
      {name.replace(/ \(.*\)$/, "")}
    </span>
  );
}

function FromAgent() {
  return (
    <Badge variant="outline" className="gap-1 border-blue-200 bg-blue-50 px-1.5 py-0 text-[10px] text-blue-800" data-testid="from-agent">
      <Bot className="size-3" /> From Agent
    </Badge>
  );
}

/** One row; it listens to its own task so the agent's changes show at once. */
function TaskRow({ task, tasks, people, selected }: { task: Task; tasks: Task[]; people: Person[]; selected: boolean }) {
  const qc = useQueryClient();
  useAgentosEvents(`task:${task.id}`, () => {
    qc.invalidateQueries({ queryKey: ["tasks"] });
    qc.invalidateQueries({ queryKey: ["activity", task.id] });
  });
  const parent = task.parentId ? tasks.find((t) => t.id === task.parentId) : undefined;
  return (
    <Link
      to={`/tasks/${task.id}`}
      data-testid="task-row"
      data-task-id={task.id}
      data-status={task.status}
      className={cn("flex flex-col gap-1 rounded-md border border-transparent px-3 py-2 hover:bg-muted", selected && "border-border bg-card shadow-sm")}
    >
      <div className="flex items-center gap-2">
        {STATUS_ICON[task.status]}
        <span className={cn("flex-1 truncate text-sm", task.status === "done" && "text-muted-foreground line-through")}>{task.title}</span>
        {task.createdBy === "agent" && <FromAgent />}
      </div>
      <div className="flex items-center gap-3 pl-5.5">
        <Assignee id={task.assignee} people={people} />
        {parent && (
          <span className="flex min-w-0 items-center gap-1 truncate text-[11px] text-muted-foreground">
            <CornerDownRight className="size-3 shrink-0" /> <span className="truncate">{parent.title}</span>
          </span>
        )}
      </div>
    </Link>
  );
}

function NewTask() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const add = useMutation({
    mutationFn: () => api.addTask({ title, assignee: ME }),
    onSuccess: (task) => {
      setTitle("");
      qc.invalidateQueries({ queryKey: ["tasks"] });
      navigate(`/tasks/${task.id}`);
    },
  });
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) add.mutate();
      }}
    >
      <input
        className="h-8 flex-1 rounded-md border border-border bg-card px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        placeholder="New task…"
        aria-label="New task title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Button size="sm" variant="outline" type="submit" disabled={!title.trim() || add.isPending}>
        <Plus className="size-3.5" /> Add
      </Button>
      {add.error && <p className="text-xs text-red-700" role="alert">{add.error.message}</p>}
    </form>
  );
}

function ActivityItem({ item, people }: { item: Activity; people: Person[] }) {
  const isAgent = item.authorId === "agent";
  const author = nameOf(people, item.authorId);
  if (item.kind === "change") {
    return (
      <div className="flex items-start gap-2 py-1.5 text-xs text-muted-foreground" data-testid="task-change">
        <ArrowRightLeft className="mt-0.5 size-3 shrink-0" />
        <span><span className={cn("font-medium", isAgent ? "text-blue-700" : "text-foreground")}>{author}</span> {item.body}</span>
      </div>
    );
  }
  return (
    <div className="py-2" data-testid="task-comment" data-author={item.authorId}>
      <div className="flex items-center gap-1.5 text-xs font-medium">
        {isAgent ? <Bot className="size-3.5" /> : <MessageSquare className="size-3.5" />}
        {author}
      </div>
      <MentionText text={item.body} className="mt-1 text-sm whitespace-pre-wrap wrap-anywhere" />
      {!isAgent && MENTION.test(item.body) && (
        <>
          <AgentQuestions target={`task_comment:${item.id}`} />
          <AgentStatus about={`task_comment:${item.id}`} />
        </>
      )}
    </div>
  );
}

function TaskDetail({ task, tasks, people }: { task: Task; tasks: Task[]; people: Person[] }) {
  const qc = useQueryClient();
  const activity = useQuery({ queryKey: ["activity", task.id], queryFn: () => api.activity(task.id) });
  const [body, setBody] = useState("");
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["tasks"] });
    qc.invalidateQueries({ queryKey: ["activity", task.id] });
  };
  const update = useMutation({ mutationFn: (change: { status?: TaskStatus; assignee?: string }) => api.updateTask(task.id, change), onSuccess: refresh });
  const comment = useMutation({ mutationFn: () => api.commentOnTask(task.id, body), onSuccess: () => (setBody(""), refresh()) });
  const parent = task.parentId ? tasks.find((t) => t.id === task.parentId) : undefined;
  const followUps = tasks.filter((t) => t.parentId === task.id);

  return (
    <div className="flex flex-col gap-4" data-testid="task-detail" data-task-id={task.id}>
      <div>
        {parent && (
          <Link to={`/tasks/${parent.id}`} className="mb-1 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <CornerDownRight className="size-3" /> Follow-up of {parent.title}
          </Link>
        )}
        <h2 className="text-lg font-semibold tracking-tight">{task.title}</h2>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select className={selectClass} aria-label="Status" value={task.status} data-testid="task-status" onChange={(e) => update.mutate({ status: e.target.value as TaskStatus })}>
            {ORDER.map((s) => <option key={s} value={s}>{STATUS_NAMES[s]}</option>)}
          </select>
          <select className={selectClass} aria-label="Assignee" value={task.assignee ?? ""} data-testid="task-assignee" onChange={(e) => update.mutate({ assignee: e.target.value })}>
            {!task.assignee && <option value="">Unassigned</option>}
            {task.assignee === "agent" && <option value="agent" disabled>Agent (working on it)</option>}
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {task.createdBy === "agent" && <FromAgent />}
          {task.docId && (
            <Link to={`/docs/${task.docId}`} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              <FileText className="size-3.5" /> Open the document
            </Link>
          )}
        </div>
        {update.error && <p className="mt-1 text-xs text-red-700" role="alert">{update.error.message}</p>}
        {task.body && <p className="mt-3 text-sm whitespace-pre-wrap wrap-anywhere">{task.body}</p>}
      </div>

      {followUps.length > 0 && (
        <div data-testid="follow-ups">
          <div className="mb-1 text-xs font-medium text-muted-foreground">Follow-ups ({followUps.length})</div>
          <div className="flex flex-col divide-y divide-border rounded-md border border-border bg-card">
            {followUps.map((f) => (
              <Link key={f.id} to={`/tasks/${f.id}`} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-muted" data-testid="follow-up">
                {STATUS_ICON[f.status]}
                <span className="flex-1 truncate">{f.title}</span>
                <Assignee id={f.assignee} people={people} />
              </Link>
            ))}
          </div>
        </div>
      )}

      <Card>
        <CardContent className="pt-3">
          <div className="mb-1 text-xs font-medium text-muted-foreground">Activity</div>
          {activity.error && <p className="text-xs text-red-700" role="alert">The activity could not be loaded: {activity.error.message}</p>}
          {activity.data?.length === 0 && <p className="py-1 text-xs text-muted-foreground">Nothing yet.</p>}
          <div className="divide-y divide-border">
            {activity.data?.map((a) => <ActivityItem key={a.id} item={a} people={people} />)}
          </div>
          <form
            className="mt-2 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (body.trim()) comment.mutate();
            }}
          >
            <MentionTextarea
              className="min-h-16"
              data-testid="task-comment-input"
              aria-label="Comment on this task (Ctrl+Enter sends)"
              placeholder="Comment, or tag @agent to hand this over…"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={submitOnModEnter}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">@agent can do the work and update this ticket, or create follow-ups and assign them.</span>
              <Button size="sm" type="submit" disabled={!body.trim() || comment.isPending}>Comment</Button>
            </div>
          </form>
          {comment.error && <p className="mt-1 text-xs text-red-700 wrap-anywhere" role="alert">Your comment was not posted: {comment.error.message}</p>}
        </CardContent>
      </Card>
    </div>
  );
}

export function TasksPage({ taskId }: { taskId?: string }) {
  const qc = useQueryClient();
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  const people = useQuery({ queryKey: ["people"], queryFn: api.people });
  const [mine, setMine] = useState(false);
  // New tasks (yours or the agent's follow-ups) and your own changes arrive on the board.
  const live = useAgentosEvents("board:tasks", () => qc.invalidateQueries({ queryKey: ["tasks"] }));
  const all = tasks.data ?? [];
  const list = mine ? all.filter((t) => t.assignee === ME && t.status !== "done") : all;
  const selected = all.find((t) => t.id === (taskId ?? "t_check")) ?? all[0];
  const mineCount = all.filter((t) => t.assignee === ME && t.status !== "done").length;

  return (
    <div className="grid min-h-screen grid-cols-[220px_minmax(0,1fr)_520px]">
      <Sidebar />
      <main className="flex min-w-0 flex-col gap-4 px-8 py-8">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
          <div role="tablist" className="flex gap-1 rounded-md bg-muted p-1 text-xs">
            {[
              { value: false, label: "All" },
              { value: true, label: `Assigned to you (${mineCount})` },
            ].map((tab) => (
              <button
                key={tab.label}
                role="tab"
                aria-selected={mine === tab.value}
                data-testid={tab.value ? "tab-mine" : "tab-all"}
                onClick={() => setMine(tab.value)}
                className={cn("rounded px-2.5 py-1", mine === tab.value ? "bg-card font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        <NewTask />
        {(tasks.error || people.error || live.error) && (
          <p className="rounded-md bg-red-50 p-3 text-sm text-red-700" role="alert">{(tasks.error ?? people.error ?? live.error)!.message}</p>
        )}
        {tasks.isPending && <p className="text-sm text-muted-foreground">Loading tasks…</p>}
        {ORDER.map((status) => {
          const group = list.filter((t) => t.status === status);
          if (!group.length) return null;
          return (
            <section key={status} data-testid={`group-${status}`}>
              <div className="mb-1 flex items-center gap-1.5 px-3 text-xs font-medium text-muted-foreground">
                {STATUS_ICON[status]} {STATUS_NAMES[status]} <span className="font-normal">{group.length}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                {group.map((t) => <TaskRow key={t.id} task={t} tasks={all} people={people.data ?? []} selected={t.id === selected?.id} />)}
              </div>
            </section>
          );
        })}
        {mine && tasks.data && list.length === 0 && <p className="px-3 text-sm text-muted-foreground">Nothing assigned to you.</p>}
      </main>
      <aside className="min-w-0 border-l border-border bg-muted/40 p-6">
        {selected ? (
          <TaskDetail key={selected.id} task={selected} tasks={all} people={people.data ?? []} />
        ) : (
          tasks.data && <p className="text-sm text-muted-foreground">Pick a task.</p>
        )}
      </aside>
    </div>
  );
}
