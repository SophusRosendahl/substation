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
export type Rule = z.infer<typeof Rule>;
export type Doc = z.infer<typeof Doc>;
export type Comment = z.infer<typeof Comment>;

/** Input of the propose_edit action, as stored on proposals. */
export const ProposeEditInput = z.object({
  docId: z.string(),
  edits: z.array(z.object({ find: z.string(), replace: z.string(), rationale: z.string() })),
});

async function get<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return schema.parse(await res.json());
}

export const api = {
  docs: () => get("/api/docs", z.array(z.object({ id: z.string(), title: z.string() }))),
  doc: (id: string) => get(`/api/docs/${id}`, Doc),
  comments: (docId: string) => get(`/api/docs/${docId}/comments`, z.array(Comment)),
  rules: () => get("/api/rules", z.array(Rule)),
  addRule: async (input: { docId: string; blockId?: string; decision: Rule["decision"]; note: string }) => {
    const res = await fetch("/api/rules", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    if (!res.ok) throw new Error(((await res.json()) as { error: string }).error);
    return Rule.parse(await res.json());
  },
  deleteRule: async (id: string) => {
    const res = await fetch(`/api/rules/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error(((await res.json()) as { error: string }).error);
  },
  addComment: async (input: { docId: string; body: string; threadId?: string; anchorBlockId?: string; anchorText?: string }) => {
    const res = await fetch("/api/comments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    if (!res.ok) throw new Error(((await res.json()) as { error: string }).error);
    return Comment.parse(await res.json());
  },
};
