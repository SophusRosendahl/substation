# AGENTS.md

Instructions for coding agents working in this repo.

## What this is

agentos is the plumbing between an app's objects (documents, comments, tasks) and the agent harness that does the work. It is not an agent loop: harnesses (LangGraph, Pi, Hermes, QM) run the agent; agentos gives them context and policy-checked tools, records every change in an event log, and streams agent activity to the app's UI.

## Layout

- `packages/core` — the contract (`src/contract.ts`) and the three define helpers (`src/define.ts`). Start here.
- `examples/contract-review` — the demo app. All backend code a developer writes lives in `agent/`:
  - `agent/interactions.ts` — what triggers the agent, what context it gets, what it may do
  - `agent/resolvers.ts` — functions that fetch context from app data
  - `agent/actions.ts` — tools the agent can call, each with a policy

## Rules

1. One way to do each thing. Use `defineInteraction`, `defineAction`, `defineResolver`; do not add alternatives.
2. Interactions reference action and resolver objects, never names as strings.
3. Action names are snake_case; they are tool names the agent sees.
4. An event is a change to an artifact. Reads, progress and tool calls are not events.
5. Policy is enforced by the engine, never by the harness. Use `propose` for anything that changes user content unless told otherwise.
6. Errors must state the fix.
7. Do not add dependencies on Vercel products.

## Commands

- `npm install`
- `npm run check` — typecheck everything. Run it before you finish.

## Decision log

Architecture decisions are recorded in the project's decision log; follow it over anything inferred from code.
