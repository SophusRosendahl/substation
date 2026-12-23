# @substation/kits

Ready-made agent modules for the items most apps have: what the agent reads, its tools with their policies, what triggers it, and the functions through which people's changes reach it. The app keeps its data (it passes a store) and its UI. Use a kit before writing these yourself.

```ts
import { commentThreads, textDocuments } from "@substation/kits";

// The app's own stores go in; what the agent reads, its tools and its trigger come out.
const comments = commentThreads(threads, { documents });
const docs = textDocuments(documents, { docOf: comments.docOf, rules: (docId) => rules.where((r) => r.docId === docId) });

export const commentMention = defineInteraction({
  name: "comment.mention",
  trigger: comments.trigger,
  context: [comments.thread, docs.document, docs.related],
  instructions: comments.instructions,
  actions: [docs.readDocument, docs.proposeEdit, comments.replyToThread],
});
```

The exact options and part names are in each file's header and in [`examples/documents/agent/tools.ts`](../../examples/documents/agent/tools.ts), which uses the first two. [`examples/quotes`](../../examples/quotes/agent/tools.ts) uses `workflowSteps`.

## The kits

- `textDocuments` (`src/text.ts`): `read_document`, `propose_edit` (quote checks; approval rules as policy), resolvers `document`, `related`.
- `commentThreads` (`src/threads.ts`): @agent trigger, `thread` resolver, `reply_to_thread`, instructions, `post` (a person's comment).
- `taskTracker` (`src/tasks.ts`): trigger, `task` and `people` resolvers, `update_task`, `comment_on_task`, `create_task`, instructions, `create` / `update` / `comment` (people's changes).
- `workflowSteps` (`src/steps.ts`): work in steps that people sign off (`signOff`) before the next starts. `trigger(name)` and `instructions(name)` per step, `step` resolver, `set_field`, `submit_step`, `own` / `saveData` / `flowOf` (as `within`) for the app's own step actions, `start` / `comment` / `approve` (people's changes). A sign-off is a person's change, not a proposal.

Tests on a real engine: `test/kits.test.ts`.
