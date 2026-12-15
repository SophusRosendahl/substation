/** The app's own API (server/api.ts), validated with zod. */
import { z } from "zod";

export const Block = z.object({ id: z.string(), text: z.string() });
export const Doc = z.object({ id: z.string(), title: z.string(), blocks: z.array(Block), related: z.array(z.string()) });
export const Comment = z.object({
  id: z.string(),
  threadId: z.string(),
  docId: z.string(),
  authorId: z.string(),
  body: z.string(),
  anchorBlockId: z.string().optional(),
  anchorText: z.string().optional(),
  mode: z.enum(["suggest", "edit"]).optional(),
  createdAt: z.string().optional(),
});
export const Rule = z.object({
  id: z.string(),
  docId: z.string(),
  blockId: z.string().optional(),
  section: z.string().nullable().optional(),
  decision: z.enum(["auto", "propose", "deny"]),
  note: z.string(),
});
export const TaskStatus = z.enum(["todo", "in_progress", "in_review", "done"]);
export const Task = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  status: TaskStatus,
  assignee: z.string().optional(),
  docId: z.string().optional(),
  parentId: z.string().optional(),
  createdBy: z.string(),
  createdAt: z.string().optional(),
});
export const Activity = z.object({
  id: z.string(),
  taskId: z.string(),
  authorId: z.string(),
  kind: z.enum(["comment", "change"]),
  body: z.string(),
  createdAt: z.string().optional(),
});
export const Person = z.object({ id: z.string(), name: z.string() });
export type TaskStatus = z.infer<typeof TaskStatus>;
export type Task = z.infer<typeof Task>;
export type Activity = z.infer<typeof Activity>;
export type Person = z.infer<typeof Person>;
export const STATUS_NAMES: Record<TaskStatus, string> = { todo: "To do", in_progress: "In progress", in_review: "Ready for review", done: "Done" };
export type Rule = z.infer<typeof Rule>;
export type Doc = z.infer<typeof Doc>;
export type Comment = z.infer<typeof Comment>;

/** Input of the propose_edit action, as stored on proposals. */
export const ProposeEditInput = z.object({
  docId: z.string(),
  edits: z.array(z.object({ find: z.string(), replace: z.string(), rationale: z.string() })),
});

/** `@agent` as a word of its own (the server's MENTION in server/api.ts): "ops@agent.example.com" is not a mention. */
export const MENTION = /(^|\s)@agent\b/i;

/** Calls the app's API. Errors carry the server's message, which states the fix. */
async function call<T>(method: string, url: string, schema: z.ZodType<T>, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, body ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { method });
  } catch (err) {
    throw new Error(`Cannot reach the app server (${(err as Error).message}). Check that it is running, then try again.`);
  }
  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    throw new Error((data as { error?: string } | undefined)?.error ?? `${method} ${url} answered HTTP ${res.status}. Check the app server's log.`);
  }
  return schema.parse(data);
}

export const api = {
  docs: () => call("GET", "/api/docs", z.array(z.object({ id: z.string(), title: z.string() }))),
  doc: (id: string) => call("GET", `/api/docs/${encodeURIComponent(id)}`, Doc),
  comments: (docId: string) => call("GET", `/api/docs/${encodeURIComponent(docId)}/comments`, z.array(Comment)),
  rules: () => call("GET", "/api/rules", z.array(Rule)),
  /** One rule per document or section: saving one for a scope that has a rule replaces it. */
  setRule: (input: { docId: string; blockId?: string; decision: Rule["decision"]; note: string }) => call("POST", "/api/rules", Rule, input),
  deleteRule: (id: string) => call("DELETE", `/api/rules/${encodeURIComponent(id)}`, z.unknown()),
  people: () => call("GET", "/api/people", z.array(Person)),
  tasks: () => call("GET", "/api/tasks", z.array(Task)),
  addTask: (input: { title: string; body?: string; assignee?: string; docId?: string }) => call("POST", "/api/tasks", Task, input),
  updateTask: (id: string, change: { status?: TaskStatus; assignee?: string }) => call("PATCH", `/api/tasks/${encodeURIComponent(id)}`, Task, change),
  activity: (taskId: string) => call("GET", `/api/tasks/${encodeURIComponent(taskId)}/activity`, z.array(Activity)),
  commentOnTask: (taskId: string, body: string) => call("POST", `/api/tasks/${encodeURIComponent(taskId)}/comments`, Activity, { body }),
  addComment: (input: { docId: string; body: string; threadId?: string; anchorBlockId?: string; anchorText?: string; mode?: "suggest" | "edit" }) =>
    call("POST", "/api/comments", Comment, input),
};
