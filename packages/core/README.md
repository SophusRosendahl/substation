# @substation-ai/core

> **Building an app?** You do not install this package: `@substation-ai/engine` re-exports what an app needs from it, and its `AGENTS.md` (`npx substation guide`) says how. This package is the contract underneath, for the other packages and for people writing a harness.

The contract every other package shares, and the three helpers an app defines its agent with.

```ts
import { defineTool, defineInteraction, defineResolver, parseArtifact } from "@substation-ai/engine"; // re-exported from here
import { z } from "zod";

// What the agent reads first.
const ticket = defineResolver({
  name: "ticket",
  resolve: ({ trigger }) => getTicket(parseArtifact(trigger.artifact).id),
});

// What it may do. The engine checks the policy on every call: "auto", "propose", "deny", or a function.
const commentOnTicket = defineTool({
  name: "comment_on_ticket",
  description: "Add a comment to the ticket.",
  input: z.object({ ticketId: z.string(), body: z.string().min(1) }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  policy: "auto",
  execute: ({ ticketId, body }) => addComment(ticketId, "Agent", body),
});

// What wakes it.
export const ticketMention = defineInteraction({
  name: "ticket.mention",
  trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true },
  context: [ticket],
  instructions: "A person tagged you on this ticket. Do what their comment asks.",
  tools: [commentOnTicket],
});
```

## What is in it

| | File |
| --- | --- |
| `defineInteraction`, `defineTool`, `defineResolver` | `src/define.ts` |
| The types: events, runs, proposals, approval requests, artifact refs (`parseArtifact`) | `src/contract.ts` |
| Tool specs and the result text the model reads (`describeResult`), `formatZodError` | `src/tools.ts` |
| The prompt every harness gets (`compilePrompt`) | `src/prompt.ts` |
| What `npm run check` validates (`validateRegistry`) | `src/registry.ts` |
| `mentionsAgent(text)`: the one rule for what counts as tagging the agent | `src/mention.ts` |

The rules these helpers follow: [`AGENTS.md`](../../AGENTS.md). A full walkthrough: [tutorial 1](../../docs/tutorials/01-tag-the-agent.md).
