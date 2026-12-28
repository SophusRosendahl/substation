import { useCallback, useEffect, useRef, useState } from "react";

export type Owner = "Sam" | "Alex" | "Agent";
export interface Ticket {
  id: string;
  title: string;
  description: string;
  status: "active" | "done";
  owner: Owner;
  comments: { id: string; author: string; body: string }[];
  /** The files the agent wrote for it. */
  files: string[];
}
export interface WorkspaceFile {
  name: string;
  content: string;
  updatedAt: string;
}

/** Calls the app's API; a failure throws the API's own message, which says what to fix. */
async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => undefined)) as (T & { error?: string }) | undefined;
  if (!res.ok || data === undefined) throw new Error(data?.error ?? `${method} /api${path} failed (${res.status}).`);
  return data;
}

export const api = {
  owners: () => call<Owner[]>("/owners"),
  tickets: () => call<Ticket[]>("/tickets"),
  ticket: (id: string) => call<Ticket>(`/tickets/${id}`),
  create: (input: { title: string; description: string; owner: Owner }) => call<Ticket>("/tickets", "POST", input),
  change: (id: string, change: { status?: Ticket["status"]; owner?: Owner }) => call<Ticket>(`/tickets/${id}`, "PATCH", change),
  remove: (id: string) => call<{ ok: true }>(`/tickets/${id}`, "DELETE"),
  comment: (id: string, body: string) => call<Ticket["comments"][number]>(`/tickets/${id}/comments`, "POST", { body }),
  files: () => call<WorkspaceFile[]>("/files"),
};

/** Loads something, again every few seconds (the agent works in the background), and on demand. */
export function useLoad<T>(load: () => Promise<T>, everyMs = 2000) {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState<string>();
  // One missed call is a server restarting, which the next call makes good: only a third in a row is shown.
  const missed = useRef(0);
  const reload = useCallback(
    () =>
      void load().then(
        (v) => ((missed.current = 0), setValue(v), setError(undefined)),
        (err: Error) => ++missed.current >= 3 && setError(err.message),
      ),
    [load],
  );
  useEffect(() => {
    reload();
    const timer = setInterval(reload, everyMs);
    return () => clearInterval(timer);
  }, [reload, everyMs]);
  return [value, reload, error] as const;
}
