/**
 * The deal's tasks: a list by status, and the open task with its properties,
 * sub-tasks and activity. Tag @agent in a comment to hand the task over (it
 * updates the task as it goes) or to have it create sub-tasks for people.
 */
import { mentionsAgent } from "@agentos/core";
import { AgentStatus, MentionText, MentionTextarea, useAgentosEvents } from "@agentos/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Sidebar } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { api, STATUS_NAMES, type Person, type Task, type TaskStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

const ME = "u_demo";
const ORDER = Object.keys(STATUS_NAMES) as TaskStatus[];
const nameOf = (people: Person[], id?: string) => (id === "agent" ? "Agent" : (people.find((p) => p.id === id)?.name ?? id ?? "Unassigned"));
const select = "rounded border border-border bg-card px-1 py-0.5 text-sm";

function TaskLink({ task, people, selected }: { task: Task; people: Person[]; selected?: boolean }) {
  return (
    <Link
      to={`/tasks/${task.id}`}
      className={cn("flex h-9 items-center gap-3 border-b border-border/60 px-6 text-sm hover:bg-muted/60", selected && "bg-muted")}
      data-testid="task-row"
      data-status={task.status}
    >
      <span className={cn("min-w-0 flex-1 truncate", task.status === "done" && "text-muted-foreground")}>{task.title}</span>
      {task.createdBy === "agent" && <span className="text-xs text-blue-700">by Agent</span>}
      <span className="w-28 truncate text-right text-xs text-muted-foreground">{nameOf(people, task.assignee)}</span>
    </Link>
  );
}

function TaskDetail({ task, tasks, people }: { task: Task; tasks: Task[]; people: Person[] }) {
  const qc = useQueryClient();
  const activity = useQuery({ queryKey: ["activity", task.id], queryFn: () => api.activity(task.id) });
  const refresh = () => (qc.invalidateQueries({ queryKey: ["tasks"] }), qc.invalidateQueries({ queryKey: ["activity", task.id] }));
  // The agent's changes, comments and questions on this task.
  useAgentosEvents(`task:${task.id}`, refresh);
  const update = useMutation({ mutationFn: (change: { status?: TaskStatus; assignee?: string }) => api.updateTask(task.id, change), onSuccess: refresh });
  const [body, setBody] = useState("");
  const comment = useMutation({ mutationFn: () => api.commentOnTask(task.id, body), onSuccess: () => (setBody(""), refresh()) });
  const subTasks = tasks.filter((t) => t.parentId === task.id);
  const problem = activity.error ?? update.error ?? comment.error;

  return (
    <div className="flex flex-col gap-5 p-6" data-testid="task-detail" data-agentos-artifact={`task:${task.id}`}>
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{task.title}</h2>
        <p className="mt-2 text-sm whitespace-pre-wrap wrap-anywhere">{task.body}</p>
      </div>
      <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-y-2 text-sm [&_dt]:text-muted-foreground">
        <dt>Status</dt>
        <dd>
          <select className={select} aria-label="Status" value={task.status} onChange={(e) => update.mutate({ status: e.target.value as TaskStatus })}>
            {ORDER.map((s) => <option key={s} value={s}>{STATUS_NAMES[s]}</option>)}
          </select>
        </dd>
        <dt>Assignee</dt>
        <dd>
          <select className={select} aria-label="Assignee" value={task.assignee ?? ""} onChange={(e) => update.mutate({ assignee: e.target.value })}>
            {!task.assignee && <option value="">Unassigned</option>}
            {task.assignee === "agent" && <option value="agent" disabled>Agent (working on it)</option>}
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </dd>
        <dt>Reporter</dt>
        <dd>{nameOf(people, task.createdBy)}</dd>
        {task.docId && (
          <>
            <dt>Document</dt>
            <dd><Link to={`/docs/${task.docId}`} className="text-blue-700 hover:underline">Open the document</Link></dd>
          </>
        )}
      </dl>
      {subTasks.length > 0 && (
        <section className="overflow-hidden rounded-lg border border-border bg-card [&>a]:px-3" data-testid="follow-ups">
          <h3 className="border-b border-border px-3 py-1.5 text-xs font-medium text-muted-foreground">Sub-tasks</h3>
          {subTasks.map((t) => <TaskLink key={t.id} task={t} people={people} />)}
        </section>
      )}
      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">Activity</h3>
        {problem && <p className="text-xs text-red-700 wrap-anywhere" role="alert">{problem.message}</p>}
        {activity.data?.map((a) =>
          a.kind === "change" ? (
            <p key={a.id} className="text-xs text-muted-foreground" data-testid="task-change">
              <span className="font-medium text-foreground">{nameOf(people, a.authorId)}</span> {a.body}
            </p>
          ) : (
            <div key={a.id} className={cn("rounded-lg border bg-card p-3", a.authorId === "agent" ? "border-blue-200" : "border-border")} data-testid="task-comment">
              <div className="text-xs font-medium">{nameOf(people, a.authorId)}</div>
              <MentionText text={a.body} className="mt-1 text-sm" />
              {a.authorId !== "agent" && mentionsAgent(a.body) && <AgentStatus about={`task_comment:${a.id}`} />}
            </div>
          ),
        )}
        <form className="flex flex-col gap-2" onSubmit={(e) => (e.preventDefault(), body.trim() && comment.mutate())}>
          <MentionTextarea
            className="min-h-16"
            aria-label="Comment on this task (Ctrl+Enter sends)"
            placeholder="Comment, or tag @agent to hand this over…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <Button size="sm" type="submit" className="self-end" disabled={!body.trim() || comment.isPending}>Comment</Button>
        </form>
      </section>
    </div>
  );
}

export function TasksPage({ taskId }: { taskId?: string }) {
  const qc = useQueryClient();
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  const people = useQuery({ queryKey: ["people"], queryFn: api.people });
  const [mine, setMine] = useState(false);
  // New tasks (the agent's sub-tasks included) and changes made here arrive on the board.
  const live = useAgentosEvents("board:tasks", () => qc.invalidateQueries({ queryKey: ["tasks"] }));
  const all = tasks.data ?? [];
  const list = mine ? all.filter((t) => t.assignee === ME && t.status !== "done") : all;
  const selected = all.find((t) => t.id === (taskId ?? "t_check")) ?? all[0];
  const problem = tasks.error ?? people.error ?? live.error;

  return (
    <div className="grid min-h-screen grid-cols-[220px_minmax(0,1fr)_540px]">
      <Sidebar />
      <main className="min-w-0 bg-card">
        <div className="flex h-11 items-center gap-4 border-b border-border px-6 text-sm">
          <span className="font-medium">Tasks</span>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} data-testid="tab-mine" /> Only mine
          </label>
        </div>
        {problem && <p className="m-4 rounded-md bg-red-50 p-3 text-sm text-red-700" role="alert">{problem.message}</p>}
        {ORDER.map((status) => {
          const group = list.filter((t) => t.status === status);
          return group.length ? (
            <section key={status}>
              <h2 className="border-b border-border/60 bg-muted/50 px-6 py-2 text-xs font-medium">{STATUS_NAMES[status]} · {group.length}</h2>
              {group.map((t) => <TaskLink key={t.id} task={t} people={people.data ?? []} selected={t.id === selected?.id} />)}
            </section>
          ) : null;
        })}
      </main>
      <aside className="min-w-0 border-l border-border">
        {selected && <TaskDetail key={selected.id} task={selected} tasks={all} people={people.data ?? []} />}
      </aside>
    </div>
  );
}
