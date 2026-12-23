import { useCallback, useEffect, useState } from "react";

export interface Ticket {
  id: string;
  title: string;
  description: string;
  status: string;
  assignee: string;
  comments: { id: string; author: string; body: string }[];
}

/** Calls the app's API; a failure throws the API's own message, which says what to fix. */
async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => undefined)) as (T & { error?: string }) | undefined;
  if (!res.ok || data === undefined) throw new Error(data?.error ?? `${method} /api${path} failed (${res.status}).`);
  return data;
}

export const api = {
  tickets: () => call<Ticket[]>("/tickets"),
  ticket: (id: string) => call<Ticket>(`/tickets/${id}`),
  change: (id: string, status: string) => call<Ticket>(`/tickets/${id}`, "PATCH", { status }),
  comment: (id: string, body: string) => call<Ticket["comments"][number]>(`/tickets/${id}/comments`, "POST", { body }),
};

/** Loads something, and gives a way to load it again. */
export function useLoad<T>(load: () => Promise<T>) {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => void load().then((v) => (setValue(v), setError(undefined)), (err: Error) => setError(err.message)), [load]);
  useEffect(reload, [reload]);
  return [value, reload, error] as const;
}
