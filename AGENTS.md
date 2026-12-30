# AGENTS.md

For coding agents working in this repo. Needs Node 22.13+. Run `npm run check` before you finish.

## What this is

Substation connects an app's items (tickets, documents, comments) to an agent harness. It is not an agent loop: a harness (Pi, the Claude Agent SDK, Hermes, the NVIDIA NeMo Agent Toolkit) runs the agent. Substation turns people's changes into runs, gives the agent context and policy-checked tools, and keeps every change in one event log.

## Two readers

- **Building an app with Substation** (including the apps in `examples/`): read [`packages/engine/AGENTS.md`](packages/engine/AGENTS.md) first. It has the one path, the steps for adding something the agent can do, and the rules for app code. It ships inside the package, so developers' own coding agents get the same text.
- **Changing the framework** (`packages/`, `docs/`): this file.

`examples/tickets` is the shortest complete app: read it before any other code.

## Map

- `packages/core`: the contract and the three define helpers. [README](packages/core/README.md)
- `packages/engine`: `Substation`, `appApi`, the engine and its HTTP handler. [README](packages/engine/README.md)
- `packages/react`: `useAgentic`, hooks, and the templates for the page (components, e.g. `CommentPane`, `Proposals`). [README](packages/react/README.md)
- `packages/kits`: the templates for the agent (text documents, comment threads, work in steps). Use one before writing your own. [README](packages/kits/README.md)
- `packages/client`: the harness client, the Pi and Claude Agent SDK adapters, the worker, the mocked model. [README](packages/client/README.md)
- `packages/client-py`: the Python client, the Hermes and NeMo Agent Toolkit adapters. [README](packages/client-py/README.md)
- `examples/`: complete apps, all with the same layout ([README](examples/README.md)). `tickets` (`npm run dev:tickets`): the shortest app, a board where the agent owns tickets and keeps its work in Markdown files, and one policy applies, proposes or refuses. `documents` (`npm run dev:documents`): the lead demo, the agent's edits as tracked changes that a person accepts, on the kits. `quotes` (`npm run dev:quotes`): a food truck company's quotes, work in steps that people sign off. `examples/theme` is the stylesheet they share, not an app.
- `tutorials/`: four notebooks, in order (Deno's Jupyter kernel). [README](tutorials/README.md)
- `docs/`: [`guide.md`](docs/guide.md) for building an app, [`harnesses.md`](docs/harnesses.md) for the run lifecycle, the HTTP routes and writing an adapter, [`rules.md`](docs/rules.md), [`commands.md`](docs/commands.md), [`design.md`](docs/design.md), and [`your-own-app.md`](docs/your-own-app.md).
- `examples/*/test/e2e.ts`: each example's end-to-end test: the app started as `npm run dev` starts it, driven over HTTP on the mocked model (`npm run e2e`). Unit tests are the `*.test.ts` files in each package's and each example's `test/`.

## Rules

Each in a line; the full text with reasons is in [`docs/rules.md`](docs/rules.md), same numbers. Read the full rule before you work on what it covers.

1. One way to do each thing: `defineInteraction`, `defineTool`, `defineResolver`. Do not add alternatives.
2. Interactions reference tool and resolver objects, never names as strings.
3. Tool names are snake_case: the agent sees them as written.
4. An event is a change to an artifact. Reads, progress and tool calls are not events. A tool that only reads has `readOnly: true`.
5. Policy is enforced by the engine, never by the harness or the UI. Use `propose` for anything that changes user content unless told otherwise.
6. Errors state the fix. Errors from `check` and `execute` reach the agent, so write them for the agent. Word request-body failures with `formatZodError`.
7. No dependencies on Vercel products.
8. Edits target exact quotes, not positions. An input that can go out of date gets a `check`; `execute` throws `StaleError`.
9. Events whose actor is an agent never trigger interactions. People's changes are recorded with `useAgentic` in the page, or `station.record()` on the server.
10. Keep `meta` to small scalars. `meta.target` routes an event to the artifact it concerns; a tool's `target` is what it changes, `within` what that belongs to. Split refs with `parseArtifact(ref)`, not `split(":")`.
11. Two kinds of approval, never mixed: a policy's `propose` (a proposal), and the agent asking first (an approval request).
12. Rules your users set belong in a policy function that reads app data. Never in the harness or the UI.
13. An answer to a run that ended `needs_input` starts a continuation run. Do not add another way to resume.
14. The engine compiles the prompt, the tool descriptions and the result text. Adapters pass them on unchanged.
15. Policy functions are synchronous and fail closed. One verdict covers the whole call.

## When you change an example

The steps are in [`packages/engine/AGENTS.md`](packages/engine/AGENTS.md), and in full in [the guide](docs/guide.md#adding-an-interaction). Two more apply in this repo:

- The mocked model plays the agent when no API key is set. It knows only the scenarios in `packages/client/src/worker/script.ts`. New behaviour in an example needs a scenario there.
- Guard it with a case in the example's end-to-end test (`examples/<example>/test/e2e.ts`). A question is answered in the same run on the Claude Agent SDK and Hermes, and in a continuation run on Pi and the NeMo Agent Toolkit: a scenario that asks must handle both.

## When you change what app developers do

The shipped guide, `packages/engine/AGENTS.md`, is what their coding agents read. Keep it true: a change to the one path, to a define helper or to a rule for app code changes that file in the same commit.

## Commands

Options and environment variables: [`docs/commands.md`](docs/commands.md).

- `npm install`: also builds `packages/*`.
- `npm run check`: typecheck, then `substation check` on every example: is each app's agent wired correctly? JSON on stdout, exit 1 on errors, each with its fix. The command ships with `@substation-ai/engine`, so an app outside this repo has it too.
- `npm run test:new-app`: follows `docs/your-own-app.md` word for word in a new app (`docs/test/new-app.ts`). Run it when you change that guide or what a package ships.
- `npm test`: unit tests. `npm run e2e`: the examples end to end (`examples/*/test/e2e.ts`), mocked model, no network.
- `npm run dev:documents` (also `dev:tickets`, `dev:quotes`): an example on http://localhost:5173, with the mocked model unless the app's `.env` has a key. `npm run dev` is the documents app.
- `npm run build`: after changing `packages/*`, so the examples pick it up.

## Design

[`docs/design.md`](docs/design.md) is binding for v0. When a change would break one of its decisions, stop and say so instead of working around it.
