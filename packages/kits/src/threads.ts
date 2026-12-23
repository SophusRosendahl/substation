/**
 * Comment threads on text documents, where people tag the agent: the trigger
 * (an @agent comment, grouped by thread), the `thread` resolver, the
 * `reply_to_thread` action (only in the run's own thread), default
 * instructions, and `post`, the one door for a person's comment: it checks
 * the comment, stores it and records `comment.created`.
 */
import { defineAction, defineResolver, mentionsAgent, parseArtifact, type Actor, type ArtifactRef, type EventInput, type LogEvent, type PolicyContext, type TriggerDefinition } from "@substation/core";
import { z } from "zod";
import { metaRef, newId, plainId, RequestError } from "./shared.js";
import type { DocumentStore } from "./text.js";

export interface ThreadComment {
  id: string;
  threadId: string;
  docId: string;
  authorId: string;
  body: string;
  /** On a thread's first comment: the block and the exact text it is about. */
  anchorBlockId?: string;
  anchorText?: string;
  /** How the person wants the agent's edits: as suggestions (default) or applied directly. Approval rules still win. */
  mode?: "suggest" | "edit";
  createdAt?: string;
}

export interface CommentStore {
  get(id: string): ThreadComment | undefined;
  /** A thread's comments, oldest first. */
  thread(threadId: string): ThreadComment[];
  add(comment: ThreadComment): void;
}

/** Where agent events and people's changes go: `engine` from `createEngine`. */
export interface Recorder { record(event: EventInput): Promise<unknown> }

/** A person's comment: `threadId` to reply, or `anchorBlockId` + `anchorText` (and a `mode`) to start a thread on a quote. */
export const commentInput = z.object({
  docId: z.string().min(1),
  threadId: z.string().min(1).optional(),
  body: z.string().trim().min(1),
  anchorBlockId: z.string().min(1).optional(),
  anchorText: z.string().min(1).optional(),
  mode: z.enum(["suggest", "edit"]).optional(),
});
export const commentShape = '{ docId, body } plus threadId to reply, or anchorBlockId, anchorText and an optional mode ("suggest" or "edit") to start a thread on selected text';

export function commentThreads(store: CommentStore, { documents }: { documents: DocumentStore }) {
  /** The comment that triggered a run (`comment.created` events are about `comment:<id>`). */
  const commentOf = (event: LogEvent) => {
    const ref = parseArtifact(event.artifact);
    return ref.type === "comment" ? store.get(ref.id) : undefined;
  };
  const aboutComment = (about: ArtifactRef) => {
    const ref = parseArtifact(about);
    return ref.type === "comment" ? store.get(ref.id) : undefined;
  };

  /** Mentions in one thread that arrive before the agent starts are answered together; a thread runs one at a time. */
  const trigger: TriggerDefinition = { on: "comment.created", when: (e) => e.meta?.mentionsAgent === true, group: (e) => metaRef(e, "thread") };

  /**
   * The comment's thread: what it is about (`anchor`, held by its first
   * comment) and its history. `request` is every input comment, oldest first.
   */
  const thread = defineResolver({
    name: "thread",
    resolve: ({ trigger, inputs }) => {
      const comment = commentOf(trigger);
      if (!comment) return null;
      const history = store.thread(comment.threadId);
      const root = history[0] ?? comment;
      return {
        threadId: comment.threadId,
        request: inputs.map((e) => commentOf(e)?.body).filter(Boolean).join("\n\n"),
        anchor: { blockId: root.anchorBlockId, text: root.anchorText },
        history: history.map((c) => ({ author: c.authorId, body: c.body })),
      };
    },
  });

  /** The comment that started the run, when `threadId` is its thread; else an error stating the fix. */
  const ownThread = (threadId: string, about: ArtifactRef) => {
    const own = aboutComment(about);
    if (!own) throw new Error(`reply_to_thread only works in runs started by a comment; this run is about ${about}.`);
    if (threadId !== own.threadId) throw new Error(`You can only reply in this run's own thread. Call it again with threadId "${own.threadId}" (thread.threadId from the context).`);
    return own;
  };

  const replyToThread = defineAction({
    name: "reply_to_thread",
    description:
      "Reply in this run's comment thread: say what you did, or answer the user's question. Do not ask the user questions here (a plain reply never reaches you again); ask with request_approval instead.",
    input: z.object({
      threadId: plainId("c_x1y2").describe('thread.threadId from the context: the bare id, e.g. "c_x1y2", without a "thread:" prefix.'),
      body: z.string().min(1),
    }),
    target: ({ threadId }) => `thread:${threadId}`,
    within: ({ threadId }) => {
      const docId = store.thread(threadId)[0]?.docId;
      return docId ? `doc:${docId}` : undefined;
    },
    label: () => "Reply in the thread",
    policy: "auto",
    check: ({ threadId }, { run }) => void ownThread(threadId, run.about),
    execute: ({ threadId, body }, { actor, run }) => {
      const own = ownThread(threadId, run.about);
      const id = newId("c");
      store.add({ id, threadId, docId: own.docId, authorId: actor.id, body, createdAt: new Date().toISOString() });
      return { commentId: id };
    },
  });

  const instructions = [
    "You were tagged in a comment (thread.request, about the text in thread.anchor). Work out what is being asked, then do one of these:",
    "- A question only (e.g. \"is this clause standard?\"): answer it with reply_to_thread. Do not edit the document.",
    "- A change: edit with propose_edit. Fix the same issue wherever it occurs, and put every change to one document in a single call, leaving out sections whose rule in document.rules does not allow edits. Then reply with reply_to_thread saying what actually happened: for a proposal, say you made a suggestion and ask them to review it; for edits applied directly, say what changed; for anything refused or left out, say what and why.",
    "- Genuinely ambiguous (e.g. rewrite the clause or only flag it?), or the user asks you to check first: ask with request_approval, leaving out target so the question shows in this thread. Ask one question at a time, with what you found so far in the question itself, then finish with outcome needs_input; the answer starts a new run that continues your work. Do not also reply: the question is your reply.",
  ].join("\n");

  /**
   * A person's comment: checks it against the document, stores it (a reply
   * takes its thread's mode) and records `comment.created` with
   * `meta.mentionsAgent`, `meta.target` (the document) and `meta.thread`.
   * Throws RequestError, stating the fix, for bad input.
   */
  async function post(engine: Recorder, input: z.infer<typeof commentInput>, actor: Actor): Promise<ThreadComment> {
    const doc = documents.get(input.docId);
    if (!doc) throw new RequestError(`No document "${input.docId}". Valid ids: ${documents.list().map((d) => d.id).join(", ")}.`);
    const first = input.threadId ? store.thread(input.threadId)[0] : undefined;
    if (input.threadId && first?.docId !== doc.id) throw new RequestError(`No thread ${input.threadId} in document ${doc.id}. Omit threadId to start a new thread.`);
    if (input.anchorText && !input.anchorBlockId) throw new RequestError("anchorText needs anchorBlockId: the id of the block the text is in.");
    if (input.anchorBlockId) {
      const block = doc.blocks.find((b) => b.id === input.anchorBlockId);
      if (!block) throw new RequestError(`No section ${input.anchorBlockId} in ${doc.title}. Use a block id of the document.`);
      if (input.anchorText && !block.text.includes(input.anchorText)) throw new RequestError(`anchorText is not in section ${block.id}. Send the selected text exactly as it appears there.`);
    }
    const id = newId("c");
    const comment: ThreadComment = { ...input, id, threadId: input.threadId ?? id, authorId: actor.id, mode: first ? (first.mode ?? "suggest") : (input.mode ?? "suggest"), createdAt: new Date().toISOString() };
    store.add(comment);
    const meta = { mentionsAgent: mentionsAgent(comment.body), target: `doc:${doc.id}`, thread: `thread:${comment.threadId}` };
    await engine.record({ artifact: `comment:${id}`, change: "created", actor, ref: `comment:${id}`, meta });
    return comment;
  }

  return {
    trigger,
    thread,
    replyToThread,
    instructions,
    post,
    /** The document a comment-started run is about, for `textDocuments({ docOf })`. */
    docOf: (event: LogEvent) => commentOf(event)?.docId,
    /** For `textDocuments({ fallback })`: edits apply directly when the comment that started the run asked for that. */
    editMode: ({ run }: PolicyContext, { section }: { section: string }): { decision: "auto" | "propose"; reason?: string } =>
      aboutComment(run.about)?.mode === "edit" ? { decision: "auto", reason: `You asked for a direct edit and no rule covers ${section}, so it applies directly.` } : { decision: "propose" },
  };
}
