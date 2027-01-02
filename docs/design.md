# Design

For people changing Substation. Building an app? See the [guide](guide.md).

The decisions Substation v0 is built on. They are binding: when a change would break one, stop and say so instead of working around it. The rules that follow from them, for day-to-day work, are in [rules.md](rules.md).

## What it is

Substation is the plumbing between an app's own items (documents, tickets, quotes) and the agent harness that does the work. It is not an agent loop, and it never calls a model. A harness runs the agent; Substation:

- turns a person's change ("someone tagged @agent in a comment") into a run with the right context,
- gives the harness tools that are checked against a policy on every call,
- records every change to an item in one append-only log,
- shows the agent's work in the app's own page, where it acts: a tracked change in the document, not a line in a chat log.

## Decisions

- **The engine is a library.** It runs inside the app's process. Harnesses always reach it over the HTTP contract (`packages/core/src/contract.ts`), even when they run on the same machine, so the same engine can later run on its own.
- **One entry point.** `new Substation({ interactions, api, intent })` and `station.serve()`, in an app's server and in a notebook cell alike. `createEngine` and `createHandler` are what it is built on, for a server that cannot use `station.serve()`; they are not a second way.
- **An event is a change to an artifact.** Reads, progress lines and tool calls are not events; they go in the run's detail. The log stores references, not content: an event can start a run but never feeds it content, which the agent reads from the app. Runs, proposals and approval requests are artifacts too.
- **The engine enforces policy.** Every tool call goes through it, whichever harness or model runs the agent.
- **Proposals do not block the agent.** `propose` returns at once. On approval the engine validates and checks again; if the data moved on, the proposal becomes `stale` instead of being applied.
- **Edits target exact quotes, not positions.**
- **Agent traffic goes through the engine.** The agent reaches app data only through tools, and its activity reaches the page only through engine events. Ordinary traffic between the page and the app's server is not mediated.
- **React marks what wakes the agent; the server marks the rest.** `useAgentic(ref, saves)` records a person's change from the browser after the app saved it, from an outbox with one idempotency key, so it is recorded once. The server says what the agent reads (`defineResolver`) and what it may do (`defineTool`).
- **Intent by example, in one file.** The engine writes the generic parts of the prompt; what the app wants is written once, in `agent/intent.yaml`, as cases of a specific input and the right output for each input type. The agent's instructions are written from the cases (placeholders as written, never the eval's values), and `substation eval` plays the same cases on the model. Policies stay in code: the file says what should happen, the engine enforces what may.
- **Templates for the common parts, and they never hold the app's data.** For the page: components (`@substation-ai/react`), e.g. a comment pane or proposals to accept. For the agent: kits (`@substation-ai/kits`), e.g. text documents or work in steps. The app passes in its data and its functions (a kit takes them as a store), restyles the components, and can use its own part instead of any template. A part becomes a template when several kinds of apps need it; a screen only one app needs stays in that app.
- **One command, `substation`.** It ships with the engine, so every app has it: `setup` (who plays the agent), `check` (is it wired correctly, and do the evals still fit the app), `intent` and `eval` (the cases, and playing them), `guide` (for coding agents). Work on this repo itself is an npm script.
- **Agents call only Substation tools.** Adapters turn off a harness's own shell, file and web tools. A change to another system people see (an issue tracker, a calendar) is a tool whose `execute` calls that system, so policy and the log cover it.
- **No Vercel dependencies** of any kind.
- **Friendly to coding agents.** One way to do each thing, strict types, errors that state the fix, `AGENTS.md` kept current.
- **Demos are for developers.** They show how an app is built, not only the finished app, and use only the public API: no helper files or patches in the repo. They run with no cloud service and no API key, with a scripted agent, and `npm run e2e` plays them on every harness.

## Approvals

There are two kinds, and they live in different places.

1. **A proposal** is policy approval of a tool call's effect. The engine owns it, whatever the harness, and the agent does not wait for it.
2. **An approval request** is the agent asking first ("rewrite it, or just flag it?"). The engine owns the request: it is logged, shown in the app at its target, and survives a reload. The harness owns pausing and resuming. The adapter connects the two: the harness asks, the engine stores the request, a person answers in the app, and the adapter feeds the answer back through the harness's own mechanism.

- `request_approval` is a built-in tool only for harnesses without a way to ask (Pi, the NeMo Agent Toolkit). A harness with one names it at claim (`ask`).
- Substation tools never trigger a harness's own approval prompt: engine policy already covers them.
- Waiting has a limit (10 minutes by default). Then the run ends `needs_input`, the request stays open, and a later answer starts a continuation run of the same interaction. This path works with every harness.
- Approval of a harness's own tools is the harness's business, not ours.
- **A sign-off on a step of a workflow is neither.** It is a person's change to the step, recorded like any other. Who must sign is the app's rule.

## The prompt

The engine compiles the prompt, and every harness uses it as it is: `pkg.prompt.system` as the system prompt, `pkg.prompt.user` as the first user message.

`system`, in this order: a fixed preamble (who the agent acts for, that it may use only its tools, how to read a tool result); `## Instructions`, the interaction's own, verbatim; `## Asking the user`; `## Context`, one `### <resolver name>` section per resolver; and on a continuation run, the earlier question and its answer.

- A harness may put its own fixed text before `system` when it cannot drop it. It must not change or reorder `system`, or add instructions about the work.
- Text written by people reaches the prompt only inside context sections or as block quotes, never as a heading.
- The compiled prompt is the first entry of the run's detail, which makes comparing harnesses possible.
- Each context section is cut at its resolver's `maxChars` (12 000 characters by default), with a note that says so. The context is a starting point; reading more is a read-only tool, never a bigger context.

## Tools

- **One catalog.** A run's tools are its interaction's tools, minus any with a fixed `deny`, plus the built-ins. There is no other way to give an agent a tool.
- **One adapter per harness.** Each turns the catalog into its harness's tool format and routes every call to the engine. There is no generic interface for other frameworks yet (no MCP server, no catalog route).
- **Every tool call happens in a run.** The run is the unit of permission and of audit. A future surface without a triggering event starts a run first.
- **The engine words what the model reads**: each tool's description (the tool's own, followed by a note on its policy), its JSON Schema, and the text of every result. Adapters pass them on unchanged.

## Input and queueing

- **Inputs are events.** A run has one or more (`Run.inputs`). The `user` message lists them, one line each. Events carry no content, so what was said comes from the resolvers, which get every input.
- **Group.** An interaction may say which events belong together (`trigger.group`), such as a comment's thread. The default is the event's own artifact.
- **Coalesce.** An event whose interaction and group match a run that is still queued joins it as one more input (up to 10).
- **Serialize.** A queued run waits while another run of its interaction and group is working. What arrives meanwhile goes, together, into the next run.
- **Mid-run input, at finish.** A harness that can give its agent another message in the same run claims with `midRun`. A running agent is never interrupted: the engine refuses its `finish` once (`code: "new_input"`) with the new events and the context that changed, and the agent handles them before finishing again.
- A run that ended `needs_input` does not hold its group.

## Out of scope for v0

A standalone engine, hosting, an admin UI, Slack, an MCP server for outside agents, multi-agent orchestration, code execution and cloud sandboxes, interrupting a running agent, prompt-caching hints and token budgets.
