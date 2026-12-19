# AGENTS.md

Instructions for coding agents working in this repo. Needs Node 22.13+. How runs, harnesses and approvals work: `docs/guide.md`.

## What this is

agentos is the plumbing between an app's objects (documents, comments, tasks) and the agent harness that does the work. It is not an agent loop: harnesses (Pi, the Claude Agent SDK, Hermes and the NVIDIA NeMo Agent Toolkit today; LangGraph, QM later) run the agent; agentos gives them context and policy-checked tools, records every change in an event log, and streams agent activity to the app's UI.

## Layout

- `packages/core` — the contract (`src/contract.ts`), the three define helpers (`src/define.ts`), tool specs, `describeResult` and `formatZodError` (`src/tools.ts`), the prompt compiler `compilePrompt` (`src/prompt.ts`), `validateRegistry` (`src/registry.ts`). Start here.
- `packages/engine` — `createEngine` (`src/engine.ts`), storage adapter + SQLite (`src/storage.ts`), HTTP handler and SSE (`src/http.ts`), the app's own API and production server (`appApi`, `HttpError`, `serveApp` in `src/app.ts`), Vite plugin (`src/vite.ts`: engine, app API and worker in dev).
- `packages/client` — harness client: `createClient`, `workLoop` (`src/index.ts`), `runSession`, which every adapter uses to call tools and end runs (`src/session.ts`); the Pi adapter `runWithPi` (`src/pi.ts`); the Claude Agent SDK adapter `runWithClaudeAgent` (`src/claude-agent.ts`); a ready Pi worker with a real model (`src/pi-worker.ts`: `@agentos/client/pi-worker` for the Vite plugin, the `agentos-pi-worker` command in production).
- `packages/client-py` — the Python client `agentos_client` (`Client`, `work_loop`, `RunSession`; standard library only), the Hermes adapter `run_with_hermes` (`agentos_client/hermes.py`) and the NeMo Agent Toolkit adapter `run_with_nat` (`agentos_client/nat.py`). A uv project; `--extra hermes` or `--extra nat` installs one harness (not both: their dependencies conflict).
- `packages/kits` — ready-made agent modules on the app's own data (the app passes a store). Use one before writing these yourself; no app UI.
  - `textDocuments` (`src/text.ts`): `read_document`, `propose_edit` (quote checks; approval rules as policy), resolvers `document`, `related`.
  - `commentThreads` (`src/threads.ts`): @agent trigger, `thread` resolver, `reply_to_thread`, instructions, `post` (a person's comment).
  - `taskTracker` (`src/tasks.ts`): trigger, `task` and `people` resolvers, `update_task`, `comment_on_task`, `create_task`, instructions, `create` / `update` / `comment` (people's changes).
  - `workflowSteps` (`src/steps.ts`): work in steps that people sign off (`signOff`) before the next starts. `trigger(name)` and `instructions(name)` per step, `step` resolver, `set_field`, `submit_step`, `own` / `saveData` / `flowOf` (as `within`) for the app's own step actions, `start` / `comment` / `approve` (people's changes). A sign-off is a person's change, not a proposal.
- `packages/react` — the React connector: browser client (`src/client.ts`, no React), hooks (`src/hooks.tsx`), components for the agent's work (`src/components.tsx`), mentions (`src/mention.tsx`), a text document with tracked changes (`src/text.tsx`), fields an agent fills (`src/fields.tsx`, `AgentFields`), a run's effects (`src/effects.ts`) and the default look (`styles.css`). Use its components before writing your own UI for any of these.
- `examples/contract-review` — the demo app.
  - `agent/interactions.ts` — what triggers the agent, what context it gets, what it may do. Every export is registered, so export only interactions from it.
  - `agent/actions.ts` — the kits, created on the app's stores. Approval rules decide `propose_edit`; where none applies, a comment that asked for direct edits applies them (`fallback`). Your own actions (`defineAction`) go here too; your own resolvers (`defineResolver`) go in `agent/resolvers.ts` (the demo has none, so create it).
  - `agent/db.ts`, `agent/seed.ts` — the app's own data (SQLite, one JSON record per row): documents, comments, approval rules, people, and tasks with their activity, as the stores the kits take
  - `agent/engine.ts` — wiring: `createEngine` with every export of `interactions.ts`. You don't need to edit it.
  - `server/api.ts` — the app's own API, routes in `appApi({ "POST /comments": ... })` (`body(schema)` validates, `HttpError` answers 4xx). People's comments and task changes go through the kits' doors, which store them and record the event:
    - `comment.created` (`meta.target = doc:<docId>`, `meta.thread`), from `comments.post`;
    - `task.created` / `task.updated` (`meta.target = board:tasks`) and `task_comment.created` (`meta.target = task:<taskId>`), from `tasks.create` / `update` / `comment`;
    - `rule.created` / `rule.updated` / `rule.deleted` (`meta.target = doc:<docId>`), recorded here. `POST /api/docs/:id/reset` puts a document back to its seed text.
  - `server.ts` — production server: `serveApp({ engine, api, dist })`, the engine, the API and the web build in one `node:http` server
  - `vite.config.ts` — dev: `agentos({ engine, api, worker: "@agentos/client/pi-worker" })` serves the engine and the API and starts the ready Pi worker (a real model: `ANTHROPIC_API_KEY` in `.env`, or `AGENTOS_MODEL` with its key)
  - `src/` — React UI (document page, Rules page, Tasks page), the agent's part from `@agentos/react`
- `examples/quotes` — the second demo: a quote in three steps (intake, products and prices, PDF) on `workflowSteps`, with its own actions `set_offer_lines` and `make_pdf` (`agent/actions.ts`), a PDF made with pdf-lib (`server/pdf.ts`) and one React page (`src/QuotePage.tsx`). Same layout as contract-review. `npm run dev:quotes` from the root (the test bed's worker, with contract-review's `.env`); `npm run dev -w quotes` uses the ready Pi worker with its own `.env`.
- `e2e/` — agentos's end-to-end test bed, driving the demo through its HTTP API only. Runs with no network: the model is mocked.
  - `worker.ts`: the worker for all four harnesses (`AGENTOS_HARNESS`; Hermes and the NeMo Agent Toolkit run `py_worker.py` with uv).
  - `model.ts`: a real model when a key is set, else the mocked one; its scenarios in `script.ts`, served by `mock.ts` (Pi) and `mock-server.ts` (Anthropic and OpenAI APIs).
  - `run.ts`: the scenarios; `replay.ts`: re-runs a run on a copy of the data.
- `evals/agent-dx` — tasks for measuring coding agents, and a runner. Not a spec for your work.

## Rules

1. One way to do each thing. Use `defineInteraction`, `defineAction`, `defineResolver`; do not add alternatives.
2. Interactions reference action and resolver objects, never names as strings.
3. Action names are snake_case; they are tool names the agent sees.
4. An event is a change to an artifact. Reads, progress and tool calls are not events; they go in the run's detail. A tool that only reads is `defineAction({ readOnly: true, ... })`: the engine records the call but logs no event.
5. Policy is enforced by the engine, never by the harness. Use `propose` for anything that changes user content unless told otherwise.
6. Errors must state the fix. Errors thrown in `check` or `execute` reach the agent as tool errors, so write them for the agent. Validate your API's request bodies with zod and word the failures with `formatZodError` from `@agentos/core`.
7. Do not add dependencies on Vercel products.
8. Edits target exact quotes, not positions. When an action's input can go out of date, give it a `check` that throws an error stating the fix: it runs before the call is applied or proposed, and again on approval, where a failure marks the proposal `stale` with the message as `staleReason`. In `execute`, throw `StaleError` for the same case.
9. Events whose actor is an agent never trigger interactions (no loops), nor do the engine's own `run`, `proposal` and `approval` events. App code records human changes with `engine.record()`.
10. Keep `meta` to small scalars (strings up to 200 characters). Use `meta.target` to route an event to the artifact it concerns. An action's `target` is the artifact it changes, where the UI shows the result (`doc:<docId>` for edits, `thread:<threadId>` for replies); its `within` is the artifact the target belongs to, which the engine writes into the change event's `meta.target` (a reply is within `doc:<docId>`), so a page needs one watch for people's changes and the agent's. Split refs with `parseArtifact(ref)`, not `split(":")`.
11. Two kinds of approval, never mixed (see `docs/BRIEF-approvals.md`): policy approval of an action's effect is `propose` (a proposal); the agent asking first is an approval request (`approval:<id>`). The engine owns requests; the harness owns pausing and resuming. A harness with its own "ask the user" tool (the Claude Agent SDK's AskUserQuestion, Hermes's clarify) names it at claim (`ask`) and its adapter maps it to `client.requestApproval()`; only harnesses without one (Pi, the NeMo Agent Toolkit) get the built-in `request_approval` tool. Never let an agentos tool trigger the harness's own approval prompt.
12. Rules your users set (e.g. "edits to §12 need approval") belong in a policy function that reads app data and returns `{ decision, reason }`; see `policy` in `packages/kits/src/text.ts`, which the demo feeds its rules through `textDocuments({ rules, fallback })`. User rules override the app's defaults: put a default in the branch where no rule applies. Never enforce rules in the harness or the UI.
13. An answer to a run that ended `needs_input` starts a continuation run with `continuation` in its context package. Don't add another way to resume. New input for a running run reaches its agent only through a refused `finish` (`code: "new_input"`), and only for a harness that claimed with `midRun`; never interrupt a running agent with it.
14. The engine compiles the prompt, the tool descriptions and the result text the model sees (`docs/BRIEF-agent-interface.md`). Adapters pass `pkg.prompt`, `pkg.tools` and `result.text` on unchanged; they never word prompts, policy notes or results of their own. To change what the model reads, change `packages/core/src/prompt.ts` or `tools.ts`, for every harness at once.
15. Policy functions are synchronous and fail closed: one that throws or returns no decision denies the call. They run on every call and again on approval (`ctx.approvedBy` is set). One verdict covers the whole call: when parts of one input need different outcomes, say in the action's description that the agent should send them in separate calls. Tool specs and `npm run check` show such tools as `dynamic`; the `reason` goes back to the agent with the result.

## Adding an interaction

In `examples/contract-review` (any app with the same `agent/` files works the same way):

0. **A kit first** — if `@agentos/kits` covers the artifact (text documents, comment threads, tasks), give it a store for your data in `agent/db.ts`, create it in `agent/actions.ts` and list its parts in an interaction (step 5); its doors replace step 2 and its tests are in `packages/kits/test`. Otherwise:
1. **App data** — the table and its functions in `agent/db.ts`.
2. **The human change** — in `server/api.ts`, validate the body, write the data, then record it: `engine.record({ artifact: "task:<id>", change: "created", actor: user, meta: { mentionsAgent: mentionsAgent(title), target: "doc:<docId>" } })` (`mentionsAgent` from `@agentos/core`; the UI uses the same rule). `meta.mentionsAgent` is what the trigger filters on; `meta.target` lets a page watching the document see it live.
3. **Resolver** — in `agent/resolvers.ts`, fetch what the agent needs from the trigger (`parseArtifact(trigger.artifact).id`). Its `name` is the key in the context and the heading of its prompt section. A resolver listed by several interactions gets each one's trigger: check the artifact type. When the interaction groups events, a run can have several `inputs`: cover each (the demo's `request` joins every input comment). Give the agent what it needs to start, the artifact in full and its neighbours as a list to open with a read action; `render` sets how the result reads, `maxChars` its budget (default 12 000).
4. **Action** — in `agent/actions.ts`: a zod `input` of JSON types (`.describe()` where the value comes from in the context), `target` = the artifact it changes (`task:<id>`), `within` when a page watches the artifact that one belongs to (`board:tasks`, so the agent's change reaches it like a person's), a `label` (how a call reads in the UI: `({ title }) => \`New task: ${title}\``), a `policy`, a `check` if the input can go stale, and `execute`, which runs only when applied or approved. A top-level `rationale: string` in the input becomes the proposal's `rationale`. When people can make the same change in the UI, both doors share one zod schema and one app function: the route validates with it, the action's input extends it (`taskChange` in `packages/kits/src/tasks.ts`, used by `PATCH /api/tasks/:id` and `update_task`).
5. **Interaction** — `export const taskCreated = defineInteraction({ name: "task.created_mention", trigger: { on: "task.created", when: (e) => e.meta?.mentionsAgent === true }, context: [task, document], instructions, actions: [proposeSubtasks] })` (names are unique: the demo already has `task.mention`) in `agent/interactions.ts`. Exporting it registers it. Add `group: (e) => <artifact ref>` to the trigger when events about the same thing should be handled together and one run at a time (the demo groups comments by thread and task comments by ticket). Instructions route by intent first ("a question: answer it; a change: …"); when you add an intent, check the other actions' descriptions for "always" or "never" rules it would break.
6. **Test** — in the app's `test/` folder, like `packages/kits/test/kits.test.ts` (add the folder to the `test` script's list for a new app): stores and an engine on `sqliteStorage(":memory:")`, then `engine.record` → `engine.claim` → `engine.callTool` → `engine.approve`, and close the engine in `after()`.
7. **Mock scenario** — the mocked model runs in dev when no API key is set, and always in e2e and replay. Its scenarios are in `e2e/script.ts`, shared by every harness; it only knows those and says so for anything else. Add a scenario for the new behaviour, and an e2e case in `e2e/run.ts` to guard it. A question the agent asks is answered in the same run on the Claude Agent SDK and Hermes, and in a continuation run on Pi and the NeMo Agent Toolkit: a scenario that asks must handle both.
8. Run `npm run check`.

## Commands

- `npm install` — also builds `packages/*`. Fails on Node older than 22.13.
- `npm run check` — typecheck (packages, the example, package tests, `scripts/`, `evals/`, `e2e/`), then registry validation: JSON on stdout, a one-line summary on stderr, exit 1 on errors. It loads `agent/engine.ts` and reports `not_registered` for an exported interaction the engine does not run, plus `engine_trigger`, duplicate names and invalid input schemas; warnings include `unused_action`. It checks every app under `examples/` that has `agent/interactions.ts`; a new app also needs adding to the `check` script's `tsc -b` list to be typechecked. Run it before you finish.
- `npm test` — core, engine, client, kits and React tests.
- `cd packages/client-py && uv run --extra hermes python -m unittest discover -s tests` — the Python client and the Hermes adapter, against a fake model; `--extra nat` for the NeMo Agent Toolkit adapter. Needs uv.
- `npm run e2e` — approval-rule, ask-first, hero, reads, edit-directly, ticket, assign-work and follow-up scenarios against the mocked model, then the quotes demo's (`E2E_APP=quotes` runs only those; `PORT` picks the port). `AGENTOS_HARNESS=claude-agent npm run e2e` runs them on the Claude Agent SDK, `AGENTOS_HARNESS=hermes` on Hermes and `AGENTOS_HARNESS=nat` on the NeMo Agent Toolkit (both need uv); CI runs all four. It starts its own dev server on its own data, so it can run next to `npm run dev`.
- `npm run dev` — the demo app with the test bed's worker: any of the four harnesses (`AGENTOS_HARNESS`), a real model when a key is set, else the mocked one. `npm run dev -w contract-review` starts the demo with the ready Pi worker, which needs a key. `AGENTOS_MODEL=mock` forces the mocked model; `AGENTOS_WORKER=off` starts no worker, so you can drive runs by hand over HTTP, and `AGENTOS_WORKER=<path>` starts another worker; `AGENTOS_MOCK_DELAY_MS` is the mock's pause per step (default 600).
- `npm run dev:quotes` — the quotes demo, the same way.
- `npm run replay <runId>` — re-runs a run against the mocked model on a copy of the data.
- After changing `packages/*`, run `npm run build` (or `npm run check`) so the example picks it up.

## Design briefs

`docs/BRIEF.md`, `docs/BRIEF-approvals.md` and `docs/BRIEF-agent-interface.md` (prompt, tools, input, queueing) are binding for v0. When a change would break one of their decisions, stop and say so instead of working around it.
