/** The app's own API (server/api.ts). Errors carry the server's message, which states the fix. */
import type { Person, TextDoc, ThreadComment } from "@substation-ai/kits";

export type { Person, ThreadComment as Comment };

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
  people: () => call<Person[]>("GET", at("people")),
};
