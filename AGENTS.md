# AGENTS.md

Instructions for coding agents working in this repo.

## What this is

agentos is the plumbing between an app's objects (documents, comments, tasks) and the agent harness that does the work. It is not an agent loop: harnesses (Pi today; LangGraph, Hermes, QM later) run the agent; agentos gives them context and policy-checked tools, records every change in an event log, and streams agent activity to the app's UI.

## Layout

- `packages/core` — the contract (`src/contract.ts`), the three define helpers (`src/define.ts`), `toolsFor` and `validateRegistry`. Start here.
- `packages/engine` — `createEngine` (`src/engine.ts`), storage adapter + SQLite (`src/storage.ts`), HTTP handler and SSE (`src/http.ts`), Vite plugin (`src/vite.ts`).
- `packages/client` — harness client (`src/index.ts`) and the Pi adapter (`src/pi.ts`).
- `packages/react` — browser client (`src/client.ts`) and hooks (`src/index.tsx`).
- `examples/contract-review` — the demo app.
  - `agent/interactions.ts` — what triggers the agent, what context it gets, what it may do
  - `agent/resolvers.ts` — functions that fetch context from app data
  - `agent/actions.ts` — tools the agent can call, each with a policy
  - `agent/db.ts`, `agent/seed.ts` — the app's own data (SQLite), including approval rules; `agent/engine.ts` — wiring
  - `server/api.ts` — the app's own API (docs, comments); records `comment.created`
  - `harness/` — the Pi worker, model choice, mocked model
  - `src/` — React UI (document page, Rules page); `scripts/` — `replay`, `e2e`; `test/` — rule policy tests
- `evals/agent-dx` — standard tasks for coding agents and a runner.

## Rules

1. One way to do each thing. Use `defineInteraction`, `defineAction`, `defineResolver`; do not add alternatives.
2. Interactions reference action and resolver objects, never names as strings.
3. Action names are snake_case; they are tool names the agent sees.
4. An event is a change to an artifact. Reads, progress and tool calls are not events; they go in the run's detail.
5. Policy is enforced by the engine, never by the harness. Use `propose` for anything that changes user content unless told otherwise.
6. Errors must state the fix.
7. Do not add dependencies on Vercel products.
8. Edits target exact quotes, not positions. When an action's input can go out of date, give it a `check` that throws `StaleError`.
9. Events whose actor is an agent never trigger interactions (no loops). App code records human changes with `engine.record()`.
10. Keep `meta` to small scalars. Use `meta.target` to route an event to the artifact it concerns.
11. Two kinds of approval, never mixed (see `docs/BRIEF-approvals.md`): policy approval of an action's effect is `propose` (a proposal); the agent asking first is an approval request (`approval:<id>`). The engine owns requests; the harness owns pausing and resuming. Harness adapters map their native "ask the user" hook to `client.requestApproval()`; only harnesses without one (Pi) expose the built-in `request_approval` tool. Never let an agentos tool trigger the harness's own approval prompt.
12. Rules your users set (e.g. "edits to §12 need approval") belong in a policy function that reads app data and returns `{ decision, reason }`; see `editPolicy` in `examples/contract-review/agent/actions.ts`. Never enforce them in the harness or the UI.
13. An answer to a run that ended `needs_input` starts a continuation run with `continuation` in its context package. Don't add another way to resume.

## Commands

- `npm install` — also builds `packages/*`
- `npm run check` — typecheck plus registry validation (JSON). Run it before you finish.
- `npm test` — engine, client and example tests
- `npm run e2e` — approval-rule, ask-first and hero scenarios against the mocked model
- `npm run dev` — the demo app (`AGENTOS_MODEL=mock` to force the mocked model)
- After changing `packages/*`, run `npm run build` (or `npm run check`) so the example picks it up.

## Decision log

Architecture decisions are recorded in the project's decision log (not in this repo); follow it over anything inferred from code. The decisions in `docs/BRIEF.md` and `docs/BRIEF-approvals.md` are binding for v0.
