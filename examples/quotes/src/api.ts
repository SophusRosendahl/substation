/** The app's own API (server/api.ts). Errors carry the server's message, which states the fix. */
import type { Flow, FlowStep } from "@substation-ai/kits";

/** `blocked`: why you cannot approve it yet. */
export type Step = FlowStep & { blocked?: string };
export type Quote = Omit<Flow, "steps"> & { steps: Step[] };
/** What Crumb & Co. sells: `per` party is a truck, `per` portion is food and drinks. */
export interface MenuItem { sku: string; name: string; emoji: string; per: "party" | "portion"; price: number }
export interface MenuLine { sku: string; name: string; emoji: string; qty: number; price: number; discount: number; net: number; why?: string }
export interface MenuOffer { lines: MenuLine[]; list: number; net: number }
export interface PdfVersion { n: number; at: string; paymentTerms: string; validDays: number; note: string; email: { to: string; subject: string; body: string } }

async function call<T>(method: string, url: string, body?: object): Promise<T> {
  const res = await fetch(url, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch((err: Error) => {
    throw new Error(`Cannot reach the app server (${err.message}). Check that it is running, then try again.`);
  });
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw new Error(data?.error ?? `${method} ${url} answered HTTP ${res.status}. Check the app server's log.`);
  return data as T;
}

export const api = {
  menu: () => call<MenuItem[]>("GET", "/api/menu"),
  quotes: () => call<{ id: string; title: string; steps: { name: string; status: Step["status"] }[] }[]>("GET", "/api/quotes"),
  quote: (id: string) => call<Quote>("GET", `/api/quotes/${encodeURIComponent(id)}`),
  start: (input: { request: string }) => call<Flow>("POST", "/api/quotes", input),
  comment: (stepId: string, body: string) => call<unknown>("POST", `/api/steps/${encodeURIComponent(stepId)}/comments`, { body }),
  approve: (stepId: string) => call<unknown>("POST", `/api/steps/${encodeURIComponent(stepId)}/approve`, {}),
  pdfUrl: (id: string, n: number) => `/api/quotes/${encodeURIComponent(id)}/pdf/${n}`,
};
