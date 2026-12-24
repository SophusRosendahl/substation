# AGENTS.md

For coding agents working in this repo. Needs Node 22.13+. Run `npm run check` before you finish.

## What this is

Substation connects an app's items (tickets, documents, comments) to an agent harness. It is not an agent loop: a harness (Pi, the Claude Agent SDK, Hermes, the NVIDIA NeMo Agent Toolkit) runs the agent. Substation turns people's changes into runs, gives the agent context and policy-checked tools, and keeps every change in one event log.

## The one path

An app meets Substation in four places. `examples/tickets` is the shortest complete app: read it first. `examples/shifts` is the lead demo, with more tools, a policy function and proposals on the page.

| Where | What | In `examples/tickets` |
| --- | --- | --- |
| Server | `new AgentOS({ interactions, api })`, then `os.serve({ app })` | `agent/os.ts`, `server.ts` |
| API | `appApi({ "GET /tickets/:id": ... })`: the routes the page calls | `server/api.ts` |
| Agent | `defineAction` (a tool), `defineResolver` (what it reads), `defineInteraction` (what wakes it) | `agent/tools.ts`, `agent/interactions.ts` |
| Page | `useAgentic(ref, saves)` records people's changes and gives the agent's latest run | `src/TicketPage.tsx` |

There is no other entry point: no Vite plugin to add, no server to write, no files generated for you.

## Map

- `packages/core`: the contract and the three define helpers. [README](packages/core/README.md)
- `packages/engine`: `AgentOS`, `appApi`, the engine and its HTTP handler. [README](packages/engine/README.md)
- `packages/react`: `useAgentic`, hooks and components for the agent's work. [README](packages/react/README.md)
- `packages/kits`: ready-made agent modules (text documents, comment threads, tasks, workflow steps). Use one before writing your own. [README](packages/kits/README.md)
- `packages/client`: the harness client, the Pi and Claude Agent SDK adapters, the worker, the mocked model. [README](packages/client/README.md)
- `packages/client-py`: the Python client, the Hermes and NeMo Agent Toolkit adapters. [README](packages/client-py/README.md)
- `examples/`: complete apps, all with the same layout ([README](examples/README.md)). `shifts` (`npm run dev`): the lead demo, a week's shift schedule with a chat, notes that tag the agent, and one policy that applies, proposes or refuses. `tickets` (`npm run dev:tickets`): the shortest app. `documents` (`npm run dev:documents`): the agent's edits as tracked changes, under rules the users set, on the kits. `quotes` (`npm run dev:quotes`): work in steps that people sign off.
- `demos/`: notebook walkthroughs (Deno's Jupyter kernel).
- `docs/`: [`guide.md`](docs/guide.md) for building an app, [`harnesses.md`](docs/harnesses.md) for the run lifecycle, the HTTP routes and writing an adapter, [`rules.md`](docs/rules.md), [`commands.md`](docs/commands.md), [`design.md`](docs/design.md), and the stories in [`tutorials/`](docs/tutorials/README.md).
- `tests/`: one end-to-end test per example: the app started as `npm run dev` starts it, driven over HTTP on the mocked model (`npm run e2e`). Unit tests live in each package's and each example's `test/`.

## Rules

Each in a line; the full text with reasons is in [`docs/rules.md`](docs/rules.md), same numbers. Read the full rule before you work on what it covers.

1. One way to do each thing: `defineInteraction`, `defineAction`, `defineResolver`. Do not add alternatives.
2. Interactions reference action and resolver objects, never names as strings.
3. Action names are snake_case: they are the tool names the agent sees.
4. An event is a change to an artifact. Reads, progress and tool calls are not events. A tool that only reads has `readOnly: true`.
5. Policy is enforced by the engine, never by the harness or the UI. Use `propose` for anything that changes user content unless told otherwise.
6. Errors state the fix. Errors from `check` and `execute` reach the agent, so write them for the agent. Word request-body failures with `formatZodError`.
7. No dependencies on Vercel products.
8. Edits target exact quotes, not positions. An input that can go out of date gets a `check`; `execute` throws `StaleError`.
9. Events whose actor is an agent never trigger interactions. People's changes are recorded with `useAgentic` in the page, or `os.record()` on the server.
10. Keep `meta` to small scalars. `meta.target` routes an event to the artifact it concerns; an action's `target` is what it changes, `within` what that belongs to. Split refs with `parseArtifact(ref)`, not `split(":")`.
11. Two kinds of approval, never mixed: a policy's `propose` (a proposal), and the agent asking first (an approval request).
12. Rules your users set belong in a policy function that reads app data. Never in the harness or the UI.
13. An answer to a run that ended `needs_input` starts a continuation run. Do not add another way to resume.
14. The engine compiles the prompt, the tool descriptions and the result text. Adapters pass them on unchanged.
15. Policy functions are synchronous and fail closed. One verdict covers the whole call.

## Adding an interaction

Each step in full: ["Adding an interaction" in the guide](docs/guide.md#adding-an-interaction).

1. A kit first, if `@substation/kits` covers the artifact.
2. The person's change: wrap the page's save in `useAgentic`, or call `os.record()` in the API route.
3. A resolver for what the agent reads.
4. An action for each thing it may do, with a `policy`.
5. The interaction, exported from `agent/interactions.ts`. Exporting registers it.
6. A test in the app's `test/` folder, on a real engine (`examples/tickets/test/tickets.test.ts`).
7. A scenario for the mocked model (`packages/client/src/worker/script.ts`) and a case in the example's end-to-end test (`tests/<example>.test.ts`).
8. `npm run check`.

## Commands

Options and environment variables: [`docs/commands.md`](docs/commands.md).

- `npm install`: also builds `packages/*`.
- `npm run check`: typecheck, then `substation check` on every example: is each app's agent wired correctly? JSON on stdout, exit 1 on errors, each with its fix. The command ships with `@substation/engine`, so an app outside this repo has it too.
- `npm test`: unit tests. `npm run e2e`: the examples end to end (`tests/`), mocked model, no network.
- `npm run dev`: the shifts demo on http://localhost:5173, with the mocked model unless the app's `.env` has a key.
- `npm run build`: after changing `packages/*`, so the examples pick it up.

## Design

[`docs/design.md`](docs/design.md) is binding for v0. When a change would break one of its decisions, stop and say so instead of working around it.
