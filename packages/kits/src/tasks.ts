/**
 * Tasks (tickets) people hand to the agent by tagging it in a task comment:
 * the trigger (grouped by task), the `task` and `people` resolvers, the
 * `update_task`, `comment_on_task` and `create_task` actions (only on the task
 * the agent was tagged on; only a person closes a task), default instructions,
 * and the doors for people's own changes (`create`, `update`, `comment`), which
 * store the change and record its event. Statuses are fixed:
 * todo → in_progress → in_review → done.
 */
import { defineAction, defineResolver, mentionsAgent, parseArtifact, type Actor, type ArtifactRef, type LogEvent, type TriggerDefinition } from "@substation/core";
import { z } from "zod";
import { metaRef, nameOf, newId, plainId, RequestError, type Person } from "./shared.js";
import type { Recorder } from "./threads.js";

export const TASK_STATUSES = ["todo", "in_progress", "in_review", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const STATUS_NAMES: Record<TaskStatus, string> = { todo: "To do", in_progress: "In progress", in_review: "Ready for review", done: "Done" };

/** A ticket. `assignee` is a person's id, "agent", or absent; `parentId` makes it a follow-up of another task. */
export interface Task {
  id: string;
  title: string;
  body: string;
  status: TaskStatus;
  assignee?: string;
  docId?: string;
  parentId?: string;
  createdBy: string;
  createdAt?: string;
}

/** A task's history: comments, and changes such as "moved this to Ready for review". */
export interface Activity { id: string; taskId: string; authorId: string; kind: "comment" | "change"; body: string; createdAt?: string }

export interface TaskStore {
  get(id: string): Task | undefined;
  list(): Task[];
  /** Inserts or replaces the task. */
  save(task: Task): void;
  /** A task's activity, oldest first. */
  activity(taskId: string): Activity[];
  activityItem(id: string): Activity | undefined;
  addActivity(item: Activity): void;
}

/** A change to a task's status and/or assignee: one shape for both doors, a person's (`update`) and the agent's (`update_task`). */
export const taskChange = z.object({ status: z.enum(TASK_STATUSES).optional(), assignee: z.string().min(1).optional() });
export const taskInput = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().default(""),
  assignee: z.string().min(1).optional(),
  docId: z.string().min(1).optional(),
});
export const taskCommentInput = z.object({ body: z.string().trim().min(1) });

export function taskTracker(store: TaskStore, { people }: { people: Person[] }) {
  const now = () => new Date().toISOString();
  /** The task comment a run was started from (`task_comment:<id>`), and its task. */
  const fromEvent = (event: LogEvent) => {
    const ref = parseArtifact(event.artifact);
    const comment = ref.type === "task_comment" ? store.activityItem(ref.id) : undefined;
    const task = comment && store.get(comment.taskId);
    return comment && task ? { comment, task } : undefined;
  };
  /** The agent stays on the ticket it was tagged on. */
  const requireOwnTask = (taskId: string, about: ArtifactRef) => {
    const ref = parseArtifact(about);
    const own = ref.type === "task_comment" ? store.activityItem(ref.id)?.taskId : undefined;
    if (!own) throw new Error(`Task actions only work in runs started from a task comment; this run is about ${about}.`);
    if (taskId !== own) throw new Error(`You can only change the task you were tagged on. Call it again with taskId "${own}" (task.taskId from the context).`);
  };
  const knownPerson = (id: string, fix = `Use an id from people in the context: ${people.map((p) => p.id).join(", ")}.`) => {
    if (!people.some((p) => p.id === id)) throw new RequestError(`No person "${id}". ${fix}`);
  };
  const addActivity = (taskId: string, authorId: string, kind: Activity["kind"], body: string) => {
    const item = { id: newId(kind === "comment" ? "tc" : "a"), taskId, authorId, kind, body, createdAt: now() };
    store.addActivity(item);
    return item;
  };
  /** Applies a change and records it in the task's activity as `by`. Returns it as a sentence, or null if nothing changed. */
  const change = (task: Task, { status, assignee }: z.infer<typeof taskChange>, by: string): string | null => {
    const parts = [
      status && status !== task.status && `moved this to ${STATUS_NAMES[status]}`,
      assignee && assignee !== task.assignee && `assigned it to ${nameOf(people, assignee)}`,
    ].filter(Boolean);
    if (!parts.length) return null;
    store.save({ ...task, status: status ?? task.status, ...(assignee ? { assignee } : {}) });
    return addActivity(task.id, by, "change", parts.join(" and ")).body;
  };

  /** One ticket at a time: requests on a ticket that arrive while the agent works on it wait, then go together. */
  const trigger: TriggerDefinition = { on: "task_comment.created", when: (e) => e.meta?.mentionsAgent === true, group: (e) => metaRef(e, "target") };

  /** The task the agent was tagged on: the ticket, the request (every input comment, oldest first), its history and its follow-ups. */
  const task = defineResolver({
    name: "task",
    resolve: ({ trigger, inputs }) => {
      const found = fromEvent(trigger);
      if (!found) return null;
      const { comment, task: t } = found;
      return {
        taskId: t.id,
        title: t.title,
        body: t.body,
        status: t.status,
        assignee: t.assignee ?? null,
        docId: t.docId ?? null,
        request: inputs.map((e) => fromEvent(e)?.comment.body).filter(Boolean).join("\n\n"),
        requestedBy: comment.authorId,
        activity: store.activity(t.id).map((a) => ({ author: nameOf(people, a.authorId), kind: a.kind, body: a.body })),
        followUps: store.list().filter((f) => f.parentId === t.id).map((f) => ({ title: f.title, assignee: nameOf(people, f.assignee), status: STATUS_NAMES[f.status] })),
      };
    },
  });
  /** People who can be assigned work, by id. */
  const peopleResolver = defineResolver({ name: "people", resolve: () => people });

  const taskId = plainId("t_check").describe("task.taskId from the context.");
  // Status and assignee are workflow state the person hands over by tagging the agent, so they apply directly;
  // the activity records every change with the agent as author.
  const updateTask = defineAction({
    name: "update_task",
    description:
      'Update the task you were tagged on: its status and/or who it is assigned to. Set it to in_progress and assign it to "agent" when you start work; when you finish, set in_review (Ready for review) and assign it back to the person who should check your work. Only a person closes a task: you cannot set done. Every change shows in the task\'s activity.',
    input: taskChange.extend({ taskId, assignee: taskChange.shape.assignee.describe('A person\'s id from people, or "agent" for yourself.') }),
    target: ({ taskId }) => `task:${taskId}`,
    within: () => "board:tasks",
    label: ({ status, assignee }) => [status && `Moved to ${STATUS_NAMES[status]}`, assignee && `assigned to ${nameOf(people, assignee)}`].filter(Boolean).join(", ") || "No change",
    policy: ({ status }) =>
      status === "done"
        ? { decision: "deny", reason: 'Only a person closes a task. Set status "in_review" and assign it to task.requestedBy instead.' }
        : { decision: "auto", reason: "You were tagged on this task, so its status and assignee are yours to update." },
    // The context is from when the run started: a person may have closed the task since.
    check: ({ taskId, status }, { run }) => {
      requireOwnTask(taskId, run.about);
      if (status && store.get(taskId)?.status === "done") throw new Error("A person closed this task while you worked, so its status stays Done. Say what you did with comment_on_task instead.");
    },
    execute: ({ taskId, status, assignee }, { actor }) => {
      if (!status && !assignee) throw new Error("Nothing to change: send status, assignee or both.");
      if (assignee && assignee !== "agent") knownPerson(assignee);
      return { changed: change(store.get(taskId)!, { status, assignee }, actor.id) ?? "nothing: the task already had these values" };
    },
  });

  const commentOnTask = defineAction({
    name: "comment_on_task",
    description:
      "Comment on the task you were tagged on: say what you did or found, or answer the question. Do not ask questions here (a plain comment never reaches you again); ask with request_approval instead.",
    input: z.object({ taskId, body: z.string().min(1) }),
    target: ({ taskId }) => `task:${taskId}`,
    label: () => "Comment on the task",
    policy: "auto",
    check: ({ taskId }, { run }) => void requireOwnTask(taskId, run.about),
    execute: ({ taskId, body }, { actor }) => {
      return { commentId: addActivity(taskId, actor.id, "comment", body).id };
    },
  });

  const createTask = defineAction({
    name: "create_task",
    description:
      "Create a follow-up of the task you were tagged on and assign it to a person: work only a person can do, such as a decision or a call with the customer. One call per task. The person sees it in their task list.",
    input: z.object({
      parentId: plainId("t_check").describe("task.taskId from the context: the new task is a follow-up of it."),
      title: z.string().min(1).max(120).describe('What to do, as an instruction, e.g. "Approve the §7 liability cap change".'),
      body: z.string().describe("Why, and what done looks like."),
      assignee: z.string().describe("A person's id from people."),
    }),
    target: () => "board:tasks",
    label: ({ title, assignee }) => `New task for ${nameOf(people, assignee)}: ${title}`,
    policy: "auto",
    check: ({ parentId, assignee }, { run }) => {
      requireOwnTask(parentId, run.about);
      knownPerson(assignee);
    },
    execute: ({ parentId, title, body, assignee }, { actor }) => {
      const parent = store.get(parentId)!;
      const id = newId("t");
      store.save({ id, title, body, status: "todo", assignee, parentId, createdBy: actor.id, createdAt: now(), ...(parent.docId ? { docId: parent.docId } : {}) });
      return { taskId: id };
    },
  });

  const instructions = [
    "You were tagged in a comment on a task (task.request; the ticket is task.title and task.body, its history task.activity). Work out what is being asked, then do one of these:",
    "- Work you can do yourself, such as checking a document (task.docId, if you have a tool to read it): first update_task to in_progress, assigned to \"agent\". Do the work. Then update_task to in_review (Ready for review), assigned back to task.requestedBy, so a person checks it, and say what you found with comment_on_task.",
    "- Work only a person can do, or you are asked to hand out or assign work: create one follow-up per piece with create_task, each assigned to the person in people whose role fits the work (task.requestedBy when no one else fits). Then update_task to in_review, assigned to task.requestedBy, so they check the split, and say what you created and for whom with comment_on_task.",
    "- A question only: answer it with comment_on_task. Change nothing.",
    "If the task is already in review or done, leave its status as it is unless you are asked to change it.",
    "- Genuinely ambiguous: ask with request_approval, leaving out target so the question shows under the comment, then finish with outcome needs_input. Do not also comment.",
    "Never set a task to done: only a person closes it. You cannot edit documents from a task: say what should change in your comment instead.",
  ].join("\n");

  const existing = (id: string) => {
    const found = store.get(id);
    if (!found) throw new RequestError(`No task ${id}. List the tasks to find its id.`, 404);
    return found;
  };
  const assignable = (id: string | undefined) => id && knownPerson(id, "Use a person's id. Hand a task to the agent with an @agent comment instead.");

  return {
    trigger,
    task,
    people: peopleResolver,
    updateTask,
    commentOnTask,
    createTask,
    instructions,
    /** A person creates a task: records `task.created` (`meta.target = board:tasks`). */
    async create(engine: Recorder, input: z.infer<typeof taskInput>, actor: Actor): Promise<Task> {
      assignable(input.assignee);
      const created: Task = { ...input, id: newId("t"), status: "todo", createdBy: actor.id, createdAt: now() };
      store.save(created);
      await engine.record({ artifact: `task:${created.id}`, change: "created", actor, meta: { target: "board:tasks" } });
      return created;
    },
    /** A person changes a task's status or assignee: recorded in its activity and as `task.updated` (`meta.target = board:tasks`). */
    async update(engine: Recorder, id: string, input: z.infer<typeof taskChange>, actor: Actor): Promise<Task> {
      assignable(input.assignee);
      if (change(existing(id), input, actor.id)) await engine.record({ artifact: `task:${id}`, change: "updated", actor, meta: { target: "board:tasks" } });
      return store.get(id)!;
    },
    /** A person comments on a task: records `task_comment.created` (`meta.target = task:<id>`), which starts a run when it tags the agent. */
    async comment(engine: Recorder, id: string, body: string, actor: Actor): Promise<Activity> {
      const item = addActivity(existing(id).id, actor.id, "comment", body);
      await engine.record({ artifact: `task_comment:${item.id}`, change: "created", actor, meta: { mentionsAgent: mentionsAgent(body), target: `task:${id}` } });
      return item;
    },
  };
}
