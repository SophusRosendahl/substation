/**
 * The app's own API: ordinary app traffic, not mediated by Substation. People's
 * comments and task changes go through the agent modules' doors (`post`,
 * `create`, `update`, `comment`), which store them and record their events;
 * rule changes are recorded here with `meta.target = doc:<docId>`, so a page
 * watching the document sees them live.
 */
import type { Principal } from "@substation/core";
import { appApi, HttpError } from "@substation/engine";
import { commentInput, sectionName, taskChange, taskCommentInput, taskInput } from "@substation/kits";
import { z } from "zod";
import { comments, tasks } from "../agent/actions.js";
import { documents, rules, setRule, taskStore, threads } from "../agent/db.js";
import { people, seed } from "../agent/seed.js";

/** v0 has no auth: one demo user. */
export const user: Principal = { kind: "human", id: "u_demo", name: "Sam (Legal)" };

const ruleInput = z.object({ docId: z.string().min(1), blockId: z.string().min(1).optional(), decision: z.enum(["auto", "propose", "deny"]), note: z.string().max(200).default("") });

function fail(message: string, status = 400): never {
  throw new HttpError(message, status);
}
const docOr404 = (id: string) => documents.get(id) ?? fail(`No document ${id}. List documents with GET /api/docs.`, 404);

export const api = appApi({
  "GET /me": () => user,
  "GET /people": () => people,
  "GET /docs": () => documents.list(),
  "GET /docs/:id": ({ params }) => docOr404(params.id!),
  "GET /docs/:id/comments": ({ params }) => threads.ofDoc(params.id!),
  // Puts a document back to its seed text: for replaying the demo (and the e2e scenarios) on the same data.
  "POST /docs/:id/reset": async ({ params, os }) => {
    const id = params.id!;
    const seeded = seed.find((d) => d.id === id) ?? fail(`No seeded document ${id}. List documents with GET /api/docs.`, 404);
    documents.saveBlocks(id, seeded.blocks);
    await os.record({ artifact: `doc:${id}`, change: "updated", actor: user });
    return documents.get(id);
  },
  "POST /comments": async ({ body, os }) => comments.post(os, await body(commentInput), user),
  "GET /rules": () => rules.all().map((r) => ({ ...r, section: r.blockId ? sectionName(documents.get(r.docId)?.blocks.find((b) => b.id === r.blockId), r.blockId) : null })),
  "POST /rules": async ({ body, os }) => {
    const input = await body(ruleInput);
    const doc = documents.get(input.docId) ?? fail(`No document "${input.docId}". Valid ids: ${documents.list().map((d) => d.id).join(", ")}.`);
    if (input.blockId && !doc.blocks.some((b) => b.id === input.blockId)) fail(`No section ${input.blockId} in ${doc.title}. Use a block id from GET /api/docs/${doc.id}, or omit blockId for the whole document.`);
    const { rule, replaced } = setRule(input);
    await os.record({ artifact: `rule:${rule.id}`, change: replaced ? "updated" : "created", actor: user, meta: { target: `doc:${doc.id}` } });
    return rule;
  },
  "DELETE /rules/:id": async ({ params, os }) => {
    const id = params.id!;
    const rule = rules.get(id) ?? fail(`No rule ${id}. List rules with GET /api/rules.`, 404);
    rules.remove(id);
    await os.record({ artifact: `rule:${id}`, change: "deleted", actor: user, meta: { target: `doc:${rule.docId}` } });
    return { ok: true };
  },
  "GET /tasks": () => taskStore.list(),
  "POST /tasks": async ({ body, os }) => tasks.create(os, await body(taskInput), user),
  "PATCH /tasks/:id": async ({ params, body, os }) => tasks.update(os, params.id!, await body(taskChange), user),
  "GET /tasks/:id/activity": ({ params }) => (taskStore.get(params.id!) ? taskStore.activity(params.id!) : fail(`No task ${params.id}. List tasks with GET /api/tasks.`, 404)),
  "POST /tasks/:id/comments": async ({ params, body, os }) => tasks.comment(os, params.id!, (await body(taskCommentInput)).body, user),
});
