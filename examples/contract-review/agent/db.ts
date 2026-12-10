/**
 * Stand-in for the app's own data layer (SQLite via Drizzle in the real
 * example). The agent files below only depend on these few functions.
 */
export interface Block { id: string; text: string }
export interface Doc { id: string; title: string; blocks: Block[]; related: string[] }
export interface Comment { id: string; threadId: string; docId: string; authorId: string; body: string; anchorBlockId?: string; anchorText?: string }

const docs = new Map<string, Doc>();
const comments = new Map<string, Comment>();

export const db = {
  doc: (id: string) => docs.get(id),
  comment: (id: string) => comments.get(id),
  thread: (threadId: string) => [...comments.values()].filter((c) => c.threadId === threadId),
  addComment: (c: Comment) => comments.set(c.id, c),
  replaceInDoc: (docId: string, find: string, replace: string) => {
    const doc = docs.get(docId);
    const block = doc?.blocks.find((b) => b.text.includes(find));
    if (!block) throw new Error(`Quoted text not found in doc:${docId}. The document changed; mark the proposal stale.`);
    block.text = block.text.replace(find, replace);
  },
};
