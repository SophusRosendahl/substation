# agentos (working name)

Agents that work inside your app's objects — documents, comments, tasks — with proposals, audit and live updates. Bring your own harness.

agentos is not an agent loop. A harness (Pi today) runs the agent; agentos turns app events into runs with the right context, gives the harness policy-checked tools, records every change in one append-only log, and streams agent activity to the UI where it acts.

Coding agents: read [`AGENTS.md`](AGENTS.md) (Claude Code loads it through `CLAUDE.md`). Developers: [`docs/guide.md`](docs/guide.md) covers the run lifecycle, writing a harness adapter, adding agentos to a plain Node app, and approvals.

## Try it

Needs Node 22.13 or newer (the engine uses `node:sqlite`).

```bash
npm install
cp examples/contract-review/.env.example examples/contract-review/.env   # add one API key, or leave empty for the mocked model
npm run dev
```

Open http://localhost:5173, select text in §7 of the contract, and comment `@agent align this with our liability cap in the playbook`. The agent reads the playbook, proposes edits to §7 and §12 (shown as tracked changes) and replies in the thread. Accept applies both.

Comment `@agent ask first: align this with our liability cap in the playbook` instead and the agent asks whether to rewrite or just flag, as a question with buttons in the thread. Answering starts a continuation run that does what you chose.

Open **Approval rules** in the sidebar to decide what happens to the agent's edits, per document or section: *Apply directly*, *Ask for approval* (the default) or *Never allow*. The rules are app data; `propose_edit`'s policy function reads them on every call, the engine enforces the result, and re-checks it when someone accepts a suggestion. A refused edit tells the agent which rule refused it.

Without an API key the mocked model runs, and it knows only these two scripted requests; anything else gets a reply saying so.

## Two kinds of approval

- **Proposals** (`policy: "propose"`, or a policy function returning it, e.g. from user-set rules): a human approves an action's effect. The agent never waits.
- **Approval requests**: the agent asks before acting. The engine stores and shows the request; the harness pauses and resumes through its own mechanism (`client.requestApproval()`), or, for harnesses without one such as Pi, the agent calls the built-in `request_approval` tool and finishes `needs_input`, and the answer starts a continuation run. See `docs/BRIEF-approvals.md`.

## The idea in one file

```ts
export const commentMention = defineInteraction({
  name: "comment.mention",
  trigger: { on: "comment.created", when: (e) => e.meta?.mentionsAgent === true },
  context: [thread, document, related],
  instructions: "You were tagged in a comment. Work out what is being asked, then…",
  actions: [readDocument, proposeEdit, replyToThread],
});
```

What the agent may see and do is defined in three files: `agent/interactions.ts`, `agent/resolvers.ts` and `agent/actions.ts`; export an interaction and the engine runs it. The rest is your app as usual: its data, its API (which records human changes with `engine.record()`), and a harness worker. See `examples/contract-review/` and the recipe in `AGENTS.md`.

## Packages

| Package | What it is |
| --- | --- |
| `@agentos/core` | The contract (`contract.ts`), `defineAction` / `defineResolver` / `defineInteraction`, `toolsFor`, `validateRegistry`, `parseArtifact`, `formatZodError` |
| `@agentos/engine` | `createEngine({ interactions, storage })`, `sqliteStorage()` on `node:sqlite`, `createHandler()` (Node `(req, res, next?)`), and `@agentos/engine/vite` |
| `@agentos/client` | Harness client: `createClient()` with `claim()` / `callTool()` / `requestApproval()`, and `workLoop()` for workers; `@agentos/client/pi` runs a context package on Pi's agent loop (`runWithPi`) |
| `@agentos/react` | `AgentosBrowserClient` (framework-agnostic) and hooks: `useProposals`, `useApprovals`, `useRunStatus`, `useToolCall`, `useAgentosEvents` |

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Demo app with engine and Pi worker, one process tree |
| `npm run check` | Typecheck, then registry validation as JSON with a one-line summary (exit 1 on errors, e.g. an interaction the engine doesn't register) |
| `npm test` | Engine, client, React and example tests |
| `npm run e2e` | Starts the app with the mocked model and runs the approval-rule, ask-first, hero and reads scenarios over HTTP |
| `npm run replay <runId>` | Re-runs a run's interaction against the mocked model on a copy of the current data |
| `npm run eval` | Agent-DX eval (see `evals/agent-dx`) |
| `npm run build -w contract-review && npm start -w contract-review` | The demo as a production server on port 3000; start the worker separately with `AGENTOS_URL=http://localhost:3000/agentos npm run worker -w contract-review` |

| Variable | Effect |
| --- | --- |
| `AGENTOS_MODEL` | `provider/model-id` or `mock`; default: the first API key set in `examples/contract-review/.env`, else the mock |
| `AGENTOS_URL` | Where a worker finds the engine, including the mount path, e.g. `http://localhost:3000/agentos` (the Vite plugin sets it) |
| `AGENTOS_WORKER=off` | `npm run dev` starts no worker; claim and call tools by hand over HTTP |
| `AGENTOS_MOCK_DELAY_MS` | The mocked model's pause before each step (default 600; e2e and replay use 0) |
| `AGENTOS_DATA_DIR` | Where the demo keeps its SQLite files (default `data/` in the working directory: `examples/contract-review/data` with the npm scripts) |
| `PORT` | Port for `npm start` (default 3000) and `npm run e2e` (default: a free one) |

## Plan

1. Contract types and developer API — done
2. Minimal engine: SQLite event log, policy, proposals, SSE, harness endpoints, Vite plugin — done
3. Pi harness via the TypeScript client — done
4. Example app: React + Vite + Tailwind + shadcn/ui + Tiptap, comments and tracked changes — done
5. Guards: `npm run check`, replay, CI against a mocked model, agent-DX eval — done
