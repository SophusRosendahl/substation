import { useCallback, useEffect, useState } from "react";

export interface Message {
  id: string;
  author: string;
  body: string;
}
export interface Shift {
  id: string;
  day: string;
  slot: string;
  role: string;
  person: string | null;
  notes: Message[];
}
export interface Person {
  name: string;
  roles: string[];
  hours: number;
  maxHours: number;
  off: string[];
}
export interface Schedule {
  shifts: Shift[];
  people: Person[];
  chat: Message[];
}

/** Calls the app's API; a failure throws the API's own message, which says what to fix. */
async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => undefined)) as (T & { error?: string }) | undefined;
  if (!res.ok || data === undefined) throw new Error(data?.error ?? `${method} /api${path} failed (${res.status}).`);
  return data;
}

export const api = {
  schedule: () => call<Schedule>("/schedule"),
  assign: (shiftId: string, person: string | null) => call<Shift>(`/shifts/${shiftId}`, "PATCH", { person }),
  note: (shiftId: string, body: string) => call<Message>(`/shifts/${shiftId}/notes`, "POST", { body }),
  message: (body: string) => call<Message>("/chat", "POST", { body }),
};

/** Loads something, and gives a way to load it again. */
export function useLoad<T>(load: () => Promise<T>) {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => void load().then((v) => (setValue(v), setError(undefined)), (err: Error) => setError(err.message)), [load]);
  useEffect(reload, [reload]);
  return [value, reload, error] as const;
}
