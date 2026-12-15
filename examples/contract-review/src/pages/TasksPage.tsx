/**
 * The deal's tickets, laid out like an issue tracker: a dense list grouped by
 * status, and the open ticket with its properties, sub-tasks and activity.
 * Tag @agent in a ticket's comment to hand work over (it updates the ticket as
 * it goes) or to have it create sub-tasks assigned to people.
 */
import { useAgentosEvents } from "@agentos/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, CheckCircle2, ChevronRight, Circle, CircleDashed, CircleDot, FileText, ListTodo, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AgentQuestions, AgentStatus, submitOnModEnter } from "@/components/Comments";
import { MentionText, MentionTextarea } from "@/components/Mention";
import { Sidebar } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { api, MENTION, STATUS_NAMES, type Activity, type Person, type Task, type TaskStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

const ME = "u_demo";
const KEY_PREFIX = "NOR";
const ORDER: TaskStatus[] = ["todo", "in_progress", "in_review", "done"];
const STATUS_ICON: Record<TaskStatus, (cls?: string) => ReactNode> = {
  todo: (c) => <Circle className={cn("size-3.5 shrink-0 text-muted-foreground", c)} />,
  in_progress: (c) => <CircleDashed className={cn("size-3.5 shrink-0 text-amber-500", c)} />,
  in_review: (c) => <CircleDot className={cn("size-3.5 shrink-0 text-blue-600", c)} />,
  done: (c) => <CheckCircle2 className={cn("size-3.5 shrink-0 text-indigo-600", c)} />,
};
const AVATAR_COLORS: Record<string, string> = { u_demo: "bg-violet-500", u_alex: "bg-amber-500" };

function nameOf(people: Person[], id: string | undefined) {
  if (id === "agent") return "Agent";
  return people.find((p) => p.id === id)?.name ?? id ?? "Unassigned";
}
const shortName = (name: string) => name.replace(/ \(.*\)$/, "");

function shortDate(iso?: string) {
  return iso ? new Date(iso).toLocaleDateString("en", { month: "short", day: "numeric" }) : "";
}

function ago(iso?: string) {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return shortDate(iso);
}

/** Issue keys (NOR-1, NOR-2, …) in creation order. */
function useKeys(tasks: Task[]) {
  const sorted = [...tasks].sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  return new Map(sorted.map((t, i) => [t.id, `${KEY_PREFIX}-${i + 1}`]));
}

function Avatar({ id, people, size = "md" }: { id?: string; people: Person[]; size?: "sm" | "md" }) {
  const box = size === "sm" ? "size-4 text-[8px]" : "size-5 text-[10px]";
  if (!id) return <span className={cn("inline-block shrink-0 rounded-full border border-dashed border-muted-foreground/60", box)} title="Unassigned" />;
  if (id === "agent") {
    return (
      <span className={cn("inline-flex shrink-0 items-center justify-center rounded-full bg-blue-600 text-white", box)} title="Agent">
        <Bot className={size === "sm" ? "size-2.5" : "size-3"} />
      </span>
    );
  }
  const name = nameOf(people, id);
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white", AVATAR_COLORS[id] ?? "bg-slate-500", box)} title={name}>
      {name.slice(0, 1)}
    </span>
  );
}

function FromAgent() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-1.5 text-[10px] font-medium leading-4 text-blue-700" data-testid="from-agent">
      <Bot className="size-3" /> Agent
    </span>
  );
}

/** One line in the list; it listens to its own task so the agent's changes show at once. */
function TaskRow({ task, tasks, people, keys, selected }: { task: Task; tasks: Task[]; people: Person[]; keys: Map<string, string>; selected: boolean }) {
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
      className={cn("group flex h-10 items-center gap-3 border-b border-border/60 px-6 text-sm hover:bg-muted/60", selected && "bg-muted")}
    >
      <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">{keys.get(task.id)}</span>
      {STATUS_ICON[task.status]()}
      <span className={cn("min-w-0 shrink truncate", task.status === "done" && "text-muted-foreground")}>{task.title}</span>
      {parent && (
        <span className="flex min-w-0 max-w-[40%] shrink-[4] items-center gap-0.5 truncate text-xs text-muted-foreground">
          <ChevronRight className="size-3 shrink-0" /> <span className="truncate">{parent.title}</span>
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-3">
        {task.createdBy === "agent" && <FromAgent />}
        <span className="w-12 text-right text-xs text-muted-foreground">{shortDate(task.createdAt)}</span>
        <Avatar id={task.assignee} people={people} />
      </span>
    </Link>
  );
}

function NewTask({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const add = useMutation({
    mutationFn: () => api.addTask({ title, assignee: ME }),
    onSuccess: (task) => {
      setTitle("");
      qc.invalidateQueries({ queryKey: ["tasks"] });
      onDone();
      navigate(`/tasks/${task.id}`);
    },
  });
  return (
    <form
      className="flex h-10 items-center gap-3 border-b border-border bg-card px-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) add.mutate();
      }}
    >
      {STATUS_ICON.todo("ml-15")}
      <input
        autoFocus
        className="h-8 flex-1 bg-transparent text-sm focus-visible:outline-none"
        placeholder="Task title, then Enter"
        aria-label="New task title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onDone()}
      />
      {add.error && <span className="text-xs text-red-700" role="alert">{add.error.message}</span>}
      <Avatar id={ME} people={[]} />
    </form>
  );
}

function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="flex h-8 items-center text-xs text-muted-foreground">{label}</dt>
      <dd className="flex h-8 min-w-0 items-center gap-2 text-sm">{children}</dd>
    </>
  );
}

const ghostSelect = "-ml-1 h-7 min-w-0 rounded px-1 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function ActivityItem({ item, people }: { item: Activity; people: Person[] }) {
  const isAgent = item.authorId === "agent";
  const author = shortName(nameOf(people, item.authorId));
  if (item.kind === "change") {
    return (
      <div className="relative flex items-center gap-2 py-1.5 pl-0.5 text-xs text-muted-foreground" data-testid="task-change">
        <Avatar id={item.authorId} people={people} size="sm" />
        <span className="min-w-0">
          <span className={cn("font-medium", isAgent ? "text-blue-700" : "text-foreground")}>{author}</span> {item.body}
          <span className="ml-1.5 opacity-70">· {ago(item.createdAt)}</span>
        </span>
      </div>
    );
  }
  return (
    <div
      className={cn("my-2 rounded-lg border bg-card px-3 py-2.5 shadow-xs", isAgent ? "border-blue-200 bg-blue-50/40" : "border-border")}
      data-testid="task-comment"
      data-author={item.authorId}
    >
      <div className="flex items-center gap-2 text-xs">
        <Avatar id={item.authorId} people={people} size="sm" />
        <span className={cn("font-medium", isAgent && "text-blue-700")}>{author}</span>
        <span className="text-muted-foreground">{ago(item.createdAt)}</span>
      </div>
      <MentionText text={item.body} className="mt-1.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere" />
      {!isAgent && MENTION.test(item.body) && (
        <div className="mt-2">
          <AgentQuestions target={`task_comment:${item.id}`} />
          <AgentStatus about={`task_comment:${item.id}`} />
        </div>
      )}
    </div>
  );
}

function TaskDetail({ task, tasks, people, keys }: { task: Task; tasks: Task[]; people: Person[]; keys: Map<string, string> }) {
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
  const subTasks = tasks.filter((t) => t.parentId === task.id);
  const doneCount = subTasks.filter((t) => t.status === "done").length;

  return (
    <div className="flex flex-col" data-testid="task-detail" data-task-id={task.id}>
      <div className="flex h-11 items-center gap-1 border-b border-border px-6 text-xs text-muted-foreground">
        <Link to="/tasks" className="hover:text-foreground">Tasks</Link>
        {parent && (
          <>
            <ChevronRight className="size-3" />
            <Link to={`/tasks/${parent.id}`} className="font-mono hover:text-foreground">{keys.get(parent.id)}</Link>
          </>
        )}
        <ChevronRight className="size-3" />
        <span className="font-mono text-foreground">{keys.get(task.id)}</span>
      </div>

      <div className="flex flex-col gap-6 px-6 py-5">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{task.title}</h2>
          {task.body ? (
            <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap text-foreground/90 wrap-anywhere">{task.body}</p>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">No description.</p>
          )}
        </div>

        <dl className="grid grid-cols-[96px_minmax(0,1fr)] rounded-lg border border-border bg-muted/30 px-3 py-1">
          <Property label="Status">
            {STATUS_ICON[task.status]()}
            <select className={ghostSelect} aria-label="Status" value={task.status} data-testid="task-status" onChange={(e) => update.mutate({ status: e.target.value as TaskStatus })}>
              {ORDER.map((s) => <option key={s} value={s}>{STATUS_NAMES[s]}</option>)}
            </select>
          </Property>
          <Property label="Assignee">
            <Avatar id={task.assignee} people={people} size="sm" />
            <select className={ghostSelect} aria-label="Assignee" value={task.assignee ?? ""} data-testid="task-assignee" onChange={(e) => update.mutate({ assignee: e.target.value })}>
              {!task.assignee && <option value="">Unassigned</option>}
              {task.assignee === "agent" && <option value="agent" disabled>Agent (working on it)</option>}
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Property>
          <Property label="Reporter">
            <Avatar id={task.createdBy} people={people} size="sm" />
            <span className="truncate">{nameOf(people, task.createdBy)}</span>
            {task.createdBy === "agent" && <FromAgent />}
          </Property>
          {task.docId && (
            <Property label="Document">
              <Link to={`/docs/${task.docId}`} className="flex min-w-0 items-center gap-1.5 text-blue-700 hover:underline">
                <FileText className="size-3.5 shrink-0" /> <span className="truncate">Open the document</span>
              </Link>
            </Property>
          )}
          {parent && (
            <Property label="Parent">
              <Link to={`/tasks/${parent.id}`} className="flex min-w-0 items-center gap-1.5 hover:underline">
                <span className="font-mono text-xs text-muted-foreground">{keys.get(parent.id)}</span>
                <span className="truncate">{parent.title}</span>
              </Link>
            </Property>
          )}
        </dl>
        {update.error && <p className="-mt-4 text-xs text-red-700" role="alert">{update.error.message}</p>}

        {subTasks.length > 0 && (
          <div data-testid="follow-ups">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <ListTodo className="size-3.5" /> Sub-tasks
              <span className="font-normal">{doneCount}/{subTasks.length}</span>
              <span className="h-1 w-16 overflow-hidden rounded-full bg-muted">
                <span className="block h-full bg-indigo-600" style={{ width: `${(doneCount / subTasks.length) * 100}%` }} />
              </span>
            </div>
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              {subTasks.map((f) => (
                <Link key={f.id} to={`/tasks/${f.id}`} className="flex h-9 items-center gap-2.5 border-b border-border/60 px-3 text-sm last:border-b-0 hover:bg-muted/60" data-testid="follow-up">
                  <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">{keys.get(f.id)}</span>
                  {STATUS_ICON[f.status]()}
                  <span className="min-w-0 flex-1 truncate">{f.title}</span>
                  <Avatar id={f.assignee} people={people} size="sm" />
                </Link>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="mb-1 text-xs font-medium text-muted-foreground">Activity</div>
          {activity.error && <p className="text-xs text-red-700" role="alert">The activity could not be loaded: {activity.error.message}</p>}
          {activity.data?.length === 0 && <p className="py-1 text-xs text-muted-foreground">No activity yet.</p>}
          <div>{activity.data?.map((a) => <ActivityItem key={a.id} item={a} people={people} />)}</div>
          <form
            className="mt-3 rounded-lg border border-border bg-card focus-within:ring-2 focus-within:ring-ring/40"
            onSubmit={(e) => {
              e.preventDefault();
              if (body.trim()) comment.mutate();
            }}
          >
            <MentionTextarea
              className="min-h-16 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
              data-testid="task-comment-input"
              aria-label="Comment on this task (Ctrl+Enter sends)"
              placeholder="Leave a comment, or tag @agent to hand this over…"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={submitOnModEnter}
            />
            <div className="flex items-center justify-between gap-2 px-3 pb-2">
              <span className="text-[11px] text-muted-foreground">@agent does the work and hands it back as Ready for review, or splits it into sub-tasks.</span>
              <Button size="sm" type="submit" disabled={!body.trim() || comment.isPending}>Comment</Button>
            </div>
          </form>
          {comment.error && <p className="mt-1 text-xs text-red-700 wrap-anywhere" role="alert">Your comment was not posted: {comment.error.message}</p>}
        </div>
      </div>
    </div>
  );
}

export function TasksPage({ taskId }: { taskId?: string }) {
  const qc = useQueryClient();
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  const people = useQuery({ queryKey: ["people"], queryFn: api.people });
  const [mine, setMine] = useState(false);
  const [adding, setAdding] = useState(false);
  // New tasks (yours or the agent's sub-tasks) and your own changes arrive on the board.
  const live = useAgentosEvents("board:tasks", () => qc.invalidateQueries({ queryKey: ["tasks"] }));
  const all = tasks.data ?? [];
  const keys = useKeys(all);
  const list = mine ? all.filter((t) => t.assignee === ME && t.status !== "done") : all;
  const selected = all.find((t) => t.id === (taskId ?? "t_check")) ?? all[0];
  const mineCount = all.filter((t) => t.assignee === ME && t.status !== "done").length;

  return (
    <div className="grid min-h-screen grid-cols-[220px_minmax(0,1fr)_540px]">
      <Sidebar />
      <main className="flex min-w-0 flex-col bg-card">
        <div className="flex h-11 items-center gap-3 border-b border-border px-6">
          <span className="text-sm font-medium">Tasks</span>
          <div role="tablist" className="flex gap-1 text-xs">
            {[
              { value: false, label: "All tasks", count: all.length },
              { value: true, label: "My tasks", count: mineCount },
            ].map((tab) => (
              <button
                key={tab.label}
                role="tab"
                aria-selected={mine === tab.value}
                data-testid={tab.value ? "tab-mine" : "tab-all"}
                onClick={() => setMine(tab.value)}
                className={cn(
                  "flex items-center gap-1.5 rounded-md border px-2 py-1",
                  mine === tab.value ? "border-border bg-muted font-medium" : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {tab.label} <span className="text-muted-foreground">{tab.count}</span>
              </button>
            ))}
          </div>
          <Button size="sm" variant="outline" className="ml-auto h-7" onClick={() => setAdding(true)}>
            <Plus className="size-3.5" /> New task
          </Button>
        </div>
        {adding && <NewTask onDone={() => setAdding(false)} />}
        {(tasks.error || people.error || live.error) && (
          <p className="m-4 rounded-md bg-red-50 p-3 text-sm text-red-700" role="alert">{(tasks.error ?? people.error ?? live.error)!.message}</p>
        )}
        {tasks.isPending && <p className="p-6 text-sm text-muted-foreground">Loading tasks…</p>}
        {ORDER.map((status) => {
          const group = list.filter((t) => t.status === status);
          if (!group.length) return null;
          return (
            <section key={status} data-testid={`group-${status}`}>
              <div className="flex h-9 items-center gap-2 border-b border-border/60 bg-muted/50 px-6 text-xs font-medium">
                <span className="w-12" />
                {STATUS_ICON[status]()} {STATUS_NAMES[status]} <span className="font-normal text-muted-foreground">{group.length}</span>
              </div>
              {group.map((t) => <TaskRow key={t.id} task={t} tasks={all} people={people.data ?? []} keys={keys} selected={t.id === selected?.id} />)}
            </section>
          );
        })}
        {mine && tasks.data && list.length === 0 && <p className="px-6 py-4 text-sm text-muted-foreground">Nothing assigned to you.</p>}
      </main>
      <aside className="min-w-0 border-l border-border bg-background">
        {selected ? (
          <TaskDetail key={selected.id} task={selected} tasks={all} people={people.data ?? []} keys={keys} />
        ) : (
          tasks.data && <p className="p-6 text-sm text-muted-foreground">Pick a task.</p>
        )}
      </aside>
    </div>
  );
}
