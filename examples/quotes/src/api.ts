/** The app's own API (server/api.ts). Errors carry the server's message, which states the fix. */
import type { Flow, FlowStep, Person } from "@agentos/kits";

export type { Flow, Person };
export type Step = FlowStep & { pending: string[] };
export type Quote = Omit<Flow, "steps"> & { steps: Step[] };
export interface OfferLine { sku: string; name: string; qty: number; price: number; discount: number; net: number; why?: string }
export interface Offer { lines: OfferLine[]; list: number; net: number }
export interface PdfVersion { n: number; at: string; paymentTerms: string; validDays: number; note: string; email: { to: string; subject: string; body: string } }

/** Who is using the app (no auth in the demo): sent as x-user. */
export const session = { user: "u_sam" };

async function call<T>(method: string, url: string, body?: object): Promise<T> {
  const headers: Record<string, string> = { "x-user": session.user, ...(body ? { "content-type": "application/json" } : {}) };
  const res = await fetch(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }).catch((err: Error) => {
    throw new Error(`Cannot reach the app server (${err.message}). Check that it is running, then try again.`);
  });
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw new Error(data?.error ?? `${method} ${url} answered HTTP ${res.status}. Check the app server's log.`);
  return data as T;
}

export const api = {
  people: () => call<Person[]>("GET", "/api/people"),
  example: () => call<{ title: string; file: { name: string; text: string } }>("GET", "/api/example"),
  quotes: () => call<{ id: string; title: string; steps: { name: string; status: Step["status"] }[] }[]>("GET", "/api/quotes"),
  quote: (id: string) => call<Quote>("GET", `/api/quotes/${encodeURIComponent(id)}`),
  start: (input: { title: string; request: { text: string; files: { name: string; text: string }[] } }) => call<Flow>("POST", "/api/quotes", input),
  comment: (stepId: string, body: string) => call<unknown>("POST", `/api/steps/${encodeURIComponent(stepId)}/comments`, { body }),
  approve: (stepId: string) => call<unknown>("POST", `/api/steps/${encodeURIComponent(stepId)}/approve`, {}),
  pdfUrl: (id: string, n: number) => `/api/quotes/${encodeURIComponent(id)}/pdf/${n}`,
};
