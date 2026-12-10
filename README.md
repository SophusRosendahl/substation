# agentos (working name)

Agents that work inside your app's objects — documents, comments, tasks — with proposals, audit and live updates. Bring your own harness.

**Status:** step 1 of the plan: the contract and the developer API. No engine yet.

## The idea in one file

```ts
export const commentMention = defineInteraction({
  name: "comment.mention",
  trigger: { on: "comment.created", when: (e) => e.meta?.mentionsAgent === true },
  context: [thread, document, related],
  instructions: "You were tagged in a comment. Make changes in the document, not just replies…",
  actions: [readDocument, proposeEdit, replyToThread],
});
```

See `examples/contract-review/agent/` for the full hero example: three files of plain functions.

## Plan

1. Contract types and developer API — **this commit**
2. Minimal engine: SQLite event log, policy, proposals, SSE, harness endpoints, Vite plugin
3. Pi harness via the TypeScript client
4. Example app: React + Vite + Tailwind + shadcn/ui + Tiptap, comments and tracked changes
5. Guards: `npm run check`, replay, CI against a mocked model, agent-DX eval
