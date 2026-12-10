# agentos (working name)

Agents that work inside your app's objects — documents, comments, tasks — with proposals, audit and live updates. Bring your own harness.

agentos is not an agent loop. A harness (Pi today) runs the agent; agentos turns app events into runs with the right context, gives the harness policy-checked tools, records every change in one append-only log, and streams agent activity to the UI where it acts.

## Try it

```bash
npm install
cp examples/contract-review/.env.example examples/contract-review/.env   # add one API key, or leave empty for the mocked model
npm run dev
```

Open http://localhost:5173, select text in §7 of the contract, and comment `@agent align this with our liability cap in the playbook`. The agent reads the playbook, proposes edits to §7 and §12 (shown as tracked changes) and replies in the thread. Accept applies both.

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

All backend code an app developer writes is in `agent/interactions.ts`, `agent/resolvers.ts` and `agent/actions.ts`. See `examples/contract-review/agent/`.

## Packages

| Package | What it is |
| --- | --- |
| `@agentos/core` | The contract (`contract.ts`), `defineAction` / `defineResolver` / `defineInteraction`, `toolsFor`, `validateRegistry` |
| `@agentos/engine` | `createEngine({ interactions, storage })`, `sqliteStorage()` on `node:sqlite`, `createHandler()` (Node `(req, res, next?)`), and `@agentos/engine/vite` |
| `@agentos/client` | Harness client: `createClient()` with `claim()` / `callTool()`; `@agentos/client/pi` runs packages on Pi's agent loop |
| `@agentos/react` | `AgentosBrowserClient` (framework-agnostic) and hooks: `useProposals`, `useRunStatus`, `useToolCall`, `useAgentosEvents` |

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Demo app with engine and Pi worker, one process tree |
| `npm run check` | Typecheck, then registry validation as JSON (exit 1 on errors) |
| `npm test` | Engine tests |
| `npm run e2e` | Starts the app with the mocked model, fires the hero comment, asserts proposal, reply and approval |
| `npm run replay <runId>` | Re-runs a run's interaction against the mocked model on a copy of the current data |
| `npm run eval` | Agent-DX eval (see `evals/agent-dx`) |

## Plan

1. Contract types and developer API — done
2. Minimal engine: SQLite event log, policy, proposals, SSE, harness endpoints, Vite plugin — done
3. Pi harness via the TypeScript client — done
4. Example app: React + Vite + Tailwind + shadcn/ui + Tiptap, comments and tracked changes — done
5. Guards: `npm run check`, replay, CI against a mocked model, agent-DX eval — done
