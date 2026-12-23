# Brief for Claude Code: build Substation v0

You are continuing an existing repo. Step 1 (the contract and developer API) is done. Your job is steps 2–5: a minimal engine, one harness, the hero demo app, and the guards that keep it working.

Read `AGENTS.md`, `packages/core/src/contract.ts` and `packages/core/src/define.ts` before writing anything. The contract is the source of truth; change it only if something is impossible, and say why in the commit message.

## What we are building

Substation is the plumbing between an app's objects (documents, comments, tasks) and the agent harness that does the work. It is **not** an agent loop. Harnesses run the agent; Substation:

- turns app events (e.g. "someone tagged @agent in a comment") into runs with the right context,
- gives the harness policy-checked tools (`auto` executes, `propose` creates a proposal a human approves, `deny` is never shown),
- records every change to an artifact in one append-only event log,
- streams agent activity to the app's UI, per object, so tool calls appear where they act (tracked changes in the document, not a chat log).

## Decisions you must follow

- **TypeScript** for the engine, the SDK and the React package.
- **Library first:** in v0 the engine runs inside the app's process. Design it so the same engine can later run standalone behind the same HTTP contract (`HttpContract` in `contract.ts`). Harnesses always talk to the engine over HTTP, even when embedded.
- **Event log rule:** an event is a change to an artifact. Reads, progress messages and tool calls are not events; they go in the run's own detail (`RunDetailEntry`). The log stores references, not content. Runs, proposals and schedules are artifacts too.
- **Policy is enforced by the engine, never the harness.** Every tool call goes through the engine.
- **Proposals don't block the agent.** `propose` returns a proposal id immediately. On approval the engine re-checks and re-validates; if quoted text no longer matches, mark the proposal `stale` instead of applying it.
- **Edits target exact quotes, not document positions.**
- **Agent traffic goes through the engine.** Agents reach app data only via tools; agent activity reaches the UI only via engine events. Ordinary frontend ↔ backend traffic is not mediated.
- **Minimal backend.** All backend code a developer writes lives in `agent/interactions.ts`, `agent/resolvers.ts`, `agent/actions.ts`. Common artifacts (text documents, comment threads, tasks) come as ready-made agent modules in `@substation/kits`, which the app creates in `agent/actions.ts` on its own data (added December 2026).
- **No Vercel dependencies** of any kind (no Next.js, no Vercel AI SDK).
- **No CLI in v0.** Use npm scripts.
- **No prebuilt app UI** in the framework; rendering the app belongs to the app. Framework components show the agent's activity only (its status, questions, proposals, tracked changes), restyled by the app (clarified December 2026).
- **Agent friendly:** one way to do each thing, strict types, errors that state the fix, `AGENTS.md` kept current.

## Steps

### Step 2 — Minimal engine (`packages/engine`)

- **Storage:** an adapter interface with a SQLite implementation. Prefer `node:sqlite` (built into Node 22) so installs need no native build; if you choose a library, it must not require native compilation.
- **Tables:** events, runs, run detail, proposals, idempotency keys.
- **Engine API (in-process):** `createEngine({ interactions, storage })` returning:
  - `record(eventInput)` → appends to the log, matches triggers, queues runs.
  - HTTP handlers for every route in `HttpContract`, mountable under `/substation`.
- **Run lifecycle:** `queued → running → done | needs_input | failed | cancelled`. On claim, run the interaction's resolvers and return a `ContextPackage` built with `toolsFor()`.
- **Tool calls:** resolve policy (fixed or per-call function), then execute, propose or deny. Record a `RunDetailEntry` for every call. Honour idempotency keys.
- **Built-ins:** `report_progress` (run detail + `run.updated` event) and `finish` (sets status and summary).
- **SSE:** `GET /events/stream?target=…` streams log events for that artifact. `GET /proposals?target=…` returns current state on load.
- **Vite plugin** (`substation/vite`): mounts the handlers in the Vite dev server and starts the harness worker as a child process, so `npm run dev` is one command.
- **Node handler** for production: a plain `(req, res)` handler usable from a ~10-line `server.ts`.

### Step 3 — Pi harness (`packages/client` + `examples/contract-review/harness`)

- **TypeScript client:** `claim()`, `callTool()`, plus converters from `ToolSpec` to Pi's tool format.
- **Worker:** a small worker that claims runs and runs them on Pi's agent loop.
- Look up Pi's current package names and SDK (`pi-agent-core` / `pi-ai` in the Pi monorepo); don't guess the API.
- **Mocked model** for tests: a scripted model that issues a fixed sequence of tool calls.

### Step 4 — Hero demo app (`examples/contract-review`)

- **Stack:** React + TypeScript + Vite, Tailwind + shadcn/ui, lucide icons, React Router, TanStack Query, zod. This is the typical Lovable / Claude Code stack; stay close to it. The document view is `@substation/react`'s `TextDocument`, not an editor library: the demo shows text with tracked changes and takes a selection as a quote, which needs no editor (decided December 2026).
- **React package** (`packages/react`): a framework-agnostic TypeScript client (SSE connection, proposals and run state, approve/reject) with thin React hooks on top: `useToolCall(name, { target, render })`, `useRunStatus(target)`, `useProposals(target)`.
- **The app:** one contract with a deliberate inconsistency in §7 and §12, plus a playbook document. Seed both on first boot.
- **Comments:** anchored to selected text, stored in the app's SQLite. Typing `@agent` in a comment calls `record()` with `meta.mentionsAgent: true`.
- **Tracked changes:** pending `propose_edit` proposals render as tracked changes (insert/delete marks) with Accept and Reject. Accept calls the approve route.
- **Live status:** the thread shows the agent's progress line live.
- **Acceptance:** from a clean clone, `npm install && npm run dev`, set one model API key, comment "@agent align this with our liability cap in the playbook" on §7. The agent reads the playbook, proposes changes in both §7 and §12, and replies in the thread. Accepting applies both edits.

### Step 5 — Guards

- `npm run check` — typecheck plus registry validation (unknown actions, duplicate names, policy overrides) with JSON output.
- `npm run replay <runId>` — re-run an interaction from the log against the mocked model.
- **CI** on a clean machine: install, start, fire the hero comment with the mocked model, assert a proposal is created.
- **Agent-DX eval scaffold:** a folder of 3 standard tasks (e.g. "add an interaction where @agent on a task proposes subtasks") and a script to run them. Scoring can be manual for now.

## Scope changes

By the owner's decision after step 5: the task-tracker demo is in v0; so are more harnesses (the Claude Agent SDK, Hermes and the NVIDIA NeMo Agent Toolkit) and a Python client, so the contract is tested from a second language. `BRIEF-agent-interface.md` fixes the prompt, tools, input and queueing contract they share.

By the owner's decision in December 2026: an app connects an item in React with one hook, `useAgentic(artifact, { change: save })` (`@substation/react`), which records each person's change from the browser after the app saved it. The browser client keeps the change in an outbox until the engine has it and retries with one idempotency key, so it is recorded once; the engine sets the signed-in person as the actor. An event only says what changed, and the agent reads the data from the app, so a recorded change can start a run but never feed it content. Backlog: recording on the server instead, with a marker on the app's save route, for apps that cannot accept a change lost when a tab closes right after a save. `engine.record()` stays for server-side code.

Also by the owner's decision in December 2026: React marks what wakes the agent (`useAgentic`); the server marks what it reads (`defineResolver`) and what it can do (`defineAction`, every export of `agent/tools.ts` a tool), whether or not people can do the same. The first time a person tags @agent on a kind of change no interaction handles, the Vite plugin writes a starter setup into `agent/` (`scaffoldAgent`): a resolver that reads the item through the app's `GET /<type>s/:id` route when there is one, and an interaction on that change offering every tool in `agent/tools.ts`. The files are the app's own from then on and are never overwritten; the agent starts on the change that was waiting. An app with no engine yet gets `agent/engine.ts` the first time the browser or a worker reaches it (`scaffoldEngine`).

Also by the owner's decision in December 2026: the demos are for developers. They show how an app is built on Substation, not only the finished app. The first is a notebook (`notebooks/build-an-agentic-app.ipynb`, TypeScript in Deno's Jupyter kernel) that installs what it needs, writes a plain React ticket tracker, connects it and opens it in the notebook, with its outputs and screenshots saved so it reads on GitHub. Its steps use only the framework's public API: no helper files or patches in the repo.

Also by the owner's decision in December 2026: `new AgentOS({ harness, model, apiKey, api })` (`@substation/engine`) is the one entry point, in a notebook cell and in an app's server alike. It keeps the event log, runs the ready worker (`@substation/client/worker`) on the harness and model it is given, serves the app (`serve()`), takes tools and interactions while it runs (`tools()`, `add()`), and sets up the starter in memory for a change nothing handles. `createEngine` and the Vite plugin are the parts it is built on, not alternatives to it. contract-review and quotes run on it: `agent/os.ts` creates the OS and `server.ts` serves it, in development and production. An API's routes record into the OS serving it (`ctx.os`), so no app module imports an engine.

Also by the owner's decision on 23 December 2026: `AgentOS` is the only entry point. The public Vite plugin (`@substation/engine/vite`), `serveApp` and the starter written as files (`scaffoldAgent`, `scaffoldEngine`) are removed; `os.serve()` mounts the engine in Vite itself, and the starter exists in memory only. Where step 2 above names the Vite plugin, read `os.serve()`.

## Out of scope for v0

Harness-configuration demo, React-targets demo (later steps), LangGraph/QM harnesses, standalone engine mode, Slack, inbound MCP for external agents, admin UI, multi-agent orchestration, hosting.

Code execution and cloud sandboxes (E2B or similar): agents call only Substation tools, and the adapters turn off the harnesses' own shell, file and web tools. The demo, the tests and `npm run e2e` run with no cloud service; e2e stays, as the guard for every harness (decided December 2026).

## How to work

- Build one thin slice end to end before broadening: get one comment to produce one proposal before polishing anything.
- Commit after each step with a message that says what works now.
- Keep `README.md` and `AGENTS.md` up to date as you go.
- If a decision above blocks you, stop and explain the conflict instead of working around it.
- **Done when** the Step 4 acceptance scenario works from a clean clone in under 5 minutes and Step 5's CI check passes.
