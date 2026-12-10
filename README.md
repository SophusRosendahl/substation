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

Comment `@agent ask first: …` instead and the agent asks whether to rewrite or just flag, as a question with buttons in the thread. Answering starts a continuation run that does what you chose.

Open **Approval rules** in the sidebar to decide what happens to the agent's edits, per document or section: *Apply directly*, *Ask for approval* (the default) or *Never allow*. The rules are app data; `propose_edit`'s policy function reads them on every call, the engine enforces the result, and re-checks it when someone accepts a suggestion. A denied edit tells the agent which rule refused it.

## Two kinds of approval

- **Proposals** (`policy: "propose"`, or a policy function returning it, e.g. from user-set rules): a human approves an action's effect. The agent never waits.
- **Approval requests**: the agent asks before acting. The engine stores and shows the request; the harness pauses and resumes through its own mechanism (`client.requestApproval()`), or, for harnesses without one such as Pi, the agent calls the built-in `request_approval` tool and finishes `needs_input`, and the answer starts a continuation run. See `docs/BRIEF-approvals.md`.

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
| `@agentos/client` | Harness client: `createClient()` with `claim()` / `callTool()` / `requestApproval()`; `@agentos/client/pi` runs packages on Pi's agent loop |
| `@agentos/react` | `AgentosBrowserClient` (framework-agnostic) and hooks: `useProposals`, `useApprovals`, `useRunStatus`, `useToolCall`, `useAgentosEvents` |

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Demo app with engine and Pi worker, one process tree |
| `npm run check` | Typecheck, then registry validation as JSON (exit 1 on errors) |
| `npm test` | Engine and client tests |
| `npm run e2e` | Starts the app with the mocked model; runs the ask-first scenario (question, answer, continuation, proposal) and the hero scenario (proposal, reply, approval) |
| `npm run replay <runId>` | Re-runs a run's interaction against the mocked model on a copy of the current data |
| `npm run eval` | Agent-DX eval (see `evals/agent-dx`) |

## Plan

1. Contract types and developer API — done
2. Minimal engine: SQLite event log, policy, proposals, SSE, harness endpoints, Vite plugin — done
3. Pi harness via the TypeScript client — done
4. Example app: React + Vite + Tailwind + shadcn/ui + Tiptap, comments and tracked changes — done
5. Guards: `npm run check`, replay, CI against a mocked model, agent-DX eval — done
