import { defineAction, type PolicyVerdict } from "@agentos/core";
import { z } from "zod";
import { db, type Rule, type RuleDecision } from "./db.js";

const strictness: Record<RuleDecision, number> = { auto: 0, propose: 1, deny: 2 };
const label = (rule: Rule) =>
  `${rule.blockId ? db.sectionName(rule.docId, rule.blockId) : "the whole document"} in ${db.doc(rule.docId)?.title ?? rule.docId}${rule.note ? ` ("${rule.note}")` : ""}`;

/**
 * Approval rules for edits, as set on the app's Rules page. For each edit the
 * most specific rule wins (section over document; none means propose); across
 * the edits of one call the strictest decision wins. The engine evaluates this
 * on every call and again when a proposal is approved.
 */
export function editPolicy(docId: string, finds: string[]): PolicyVerdict {
  const rules = db.rules().filter((r) => r.docId === docId);
  const verdicts = finds.map((find): PolicyVerdict => {
    const block = db.blockOf(docId, find);
    const rule = (block && rules.find((r) => r.blockId === block.id)) ?? rules.find((r) => !r.blockId);
    if (!rule) return { decision: "propose", reason: `No rule covers ${block ? db.sectionName(docId, block.id) : "this text"}, so edits need approval.` };
    const effect = { auto: "apply edits directly", propose: "edits need approval", deny: "edits are not allowed" }[rule.decision];
    return { decision: rule.decision, reason: `Rule for ${label(rule)}: ${effect}.` };
  });
  return verdicts.reduce((a, b) => (strictness[b.decision] > strictness[a.decision] ? b : a));
}

export const readDocument = defineAction({
  name: "read_document",
  description: "Read a document's full text, with a stable id per block. Use it to open related documents such as the playbook.",
  input: z.object({ docId: z.string() }),
  target: ({ docId }) => `doc:${docId}`,
  policy: "auto",
  execute: ({ docId }) => db.doc(docId) ?? { error: `No document ${docId}. Use an id from the related list.` },
});

export const proposeEdit = defineAction({
  name: "propose_edit",
  description:
    "Edit a document. Each edit quotes the exact current text to replace (copy it character for character; it must occur exactly once). Fix the same issue everywhere it occurs, in one call. The user's approval rules decide what happens: usually all edits become one proposal a human approves; some sections apply directly; some may not be edited at all (you get the reason).",
  input: z.object({
    docId: z.string(),
    edits: z
      .array(z.object({ find: z.string().min(1), replace: z.string(), rationale: z.string() }))
      .min(1),
  }),
  target: ({ docId }) => `doc:${docId}`,
  policy: ({ docId, edits }) => editPolicy(docId, edits.map((e) => e.find)),
  check: ({ docId, edits }) => db.checkQuotes(docId, edits.map((e) => e.find)),
  execute: ({ docId, edits }) => {
    db.replaceAll(docId, edits);
    return { applied: edits.length };
  },
});

export const replyToThread = defineAction({
  name: "reply_to_thread",
  description: "Reply in the comment thread. Always end a run with a short reply saying what you did, or ask a clarifying question.",
  input: z.object({ threadId: z.string(), body: z.string().min(1) }),
  target: ({ threadId }) => `thread:${threadId}`,
  policy: "auto",
  execute: ({ threadId, body }, { actor }) => {
    const first = db.thread(threadId)[0];
    if (!first) throw new Error(`No thread ${threadId}. Use thread.threadId from the context.`);
    const id = `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    db.addComment({ id, threadId, docId: first.docId, authorId: actor.id, body });
    return { commentId: id };
  },
});
