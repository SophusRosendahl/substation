/** The app's own API (server/api.ts). Errors carry the server's message, which states the fix. */
import type { Activity, EditRule, Person, Task, TaskStatus, TextDoc, ThreadComment } from "@substation/kits";

export type { Activity, Person, Task, TaskStatus, ThreadComment as Comment };
export type Rule = EditRule & { id: string; note: string; section: string | null };

async function call<T>(method: string, url: string, body?: object): Promise<T> {
  const res = await fetch(url, body ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { method }).catch((err: Error) => {
    throw new Error(`Cannot reach the app server (${err.message}). Check that it is running, then try again.`);
  });
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw new Error(data?.error ?? `${method} ${url} answered HTTP ${res.status}. Check the app server's log.`);
  return data as T;
}
const at = (...parts: string[]) => `/api/${parts.map(encodeURIComponent).join("/")}`;

export const api = {
  docs: () => call<{ id: string; title: string }[]>("GET", at("docs")),
  doc: (id: string) => call<TextDoc>("GET", at("docs", id)),
  comments: (docId: string) => call<ThreadComment[]>("GET", at("docs", docId, "comments")),
  addComment: (input: { docId: string; body: string; threadId?: string; anchorBlockId?: string; anchorText?: string; mode?: "suggest" | "edit" }) => call<ThreadComment>("POST", at("comments"), input),
  rules: () => call<Rule[]>("GET", at("rules")),
  /** One rule per document or section: saving one for a scope that has a rule replaces it. */
  setRule: (input: { docId: string; blockId?: string; decision: Rule["decision"]; note: string }) => call<Rule>("POST", at("rules"), input),
  deleteRule: (id: string) => call<unknown>("DELETE", at("rules", id)),
  people: () => call<Person[]>("GET", at("people")),
  tasks: () => call<Task[]>("GET", at("tasks")),
  updateTask: (id: string, change: { status?: TaskStatus; assignee?: string }) => call<Task>("PATCH", at("tasks", id), change),
  activity: (taskId: string) => call<Activity[]>("GET", at("tasks", taskId, "activity")),
  commentOnTask: (taskId: string, body: string) => call<Activity>("POST", at("tasks", taskId, "comments"), { body }),
};
