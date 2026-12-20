import type { Comment, Ticket } from "../server/schema";

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${url}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  if (!res.ok) throw new Error(((await res.json()) as { error: string }).error);
  return res.json() as Promise<T>;
}

export const api = {
  tickets: () => call<Ticket[]>("GET", "/tickets"),
  ticket: (id: string) => call<Ticket>("GET", `/tickets/${id}`),
  change: (id: string, change: Partial<Pick<Ticket, "status" | "assignee">>) => call<Ticket>("PATCH", `/tickets/${id}`, change),
  comment: (id: string, body: string) => call<Comment>("POST", `/tickets/${id}/comments`, { body }),
};
