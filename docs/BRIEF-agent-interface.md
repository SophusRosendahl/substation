# Brief: the agent interface

Binding for v0, next to `BRIEF.md` and `BRIEF-approvals.md`. It fixes the four things every harness depends on: how the prompt is compiled, how tools are exposed, how the events that start a run reach the agent, and how several of them are queued. It came out of connecting four real harnesses (Pi, the Claude Agent SDK, Hermes and the NeMo Agent Toolkit); see `learnings-real-harness.md`.

## 0. Two interfaces, one owned by Substation

- **Substation ↔ harness** is the HTTP contract in `packages/core/src/contract.ts`: `claim`, `callTool`, `requestApproval`. It is language-neutral: a harness in Python (Hermes) uses the same routes as one in TypeScript.
- **harness ↔ model** belongs to the harness. Substation never calls a model. The worker chooses the model and gives the harness its address and key.

## 1. The prompt is compiled by the engine

The claimed `ContextPackage` carries `prompt: { system, user }`. Every harness uses it as is: `system` as its system prompt and `user` as the first user message. The structured fields (`context`, `instructions`, `inputs`, `continuation`, `tools`) stay in the package for tools and UIs, not for building a second prompt.

`system`, in this order:

1. **Preamble** (fixed, the engine's): who the agent acts for, that it may use only its tools, how to read a tool result (proposed, denied, an error, or done), to do what is allowed and say what was not when a request goes beyond it, `report_progress`, `finish`.
2. **`## Instructions`**: the interaction's `instructions`, verbatim.
3. **`## Asking the user`**: how this harness asks (see §2, the ask slot).
4. **`## Context`**: one `### <resolver name>` section per resolver, in the order the interaction lists them. Each one is `render(value)` when the resolver defines `render`, otherwise pretty JSON, and is cut at `maxChars` (§3).
5. **`## Continuation`** (continuation runs only): the earlier question and the answer, as block quotes.

`user` is the input, compiled from the events that started the run (§3).

Rules:

- A harness may put its own fixed text before `system` when it cannot drop it (Hermes always opens with its identity text). It must not change or reorder `system`, and must not add instructions about the work.
- Text written by people (comments, answers) reaches the prompt only inside context sections or as block quotes, never as a heading.
- The engine records the compiled prompt in the run's detail (`{ kind: "prompt", system, user, tools }`) when the run is claimed. That makes replay and comparing harnesses possible.

## 2. How tools are exposed

- **One catalog.** The registered actions are the only tools an agent ever gets. A run's tools are its interaction's actions, minus any with a fixed `deny`, plus the built-ins. There is no other way to give an agent a tool.
- **Four harnesses, one adapter each.** Pi, the Claude Agent SDK, Hermes and the NeMo Agent Toolkit. Each adapter turns the catalog into its harness's own tool format (a Pi `AgentTool`, an in-process MCP server, a Hermes toolset, NAT functions) and routes every call to the engine. There is no generic interface for other frameworks yet (no MCP server, no catalog route); supporting one means writing its adapter.
- **The harness's own tools stay off.** Adapters switch off built-ins and toolsets (web search, shell, files), keeping only the native ask tool. A change to another system people see, such as a Linear issue, is an action whose `execute` calls that system's API, so policy and the event log cover it like any other.
- **Every tool call happens in a run.** The run is the unit of permission (who the agent acts for, which interaction) and of audit. A future surface without a triggering event (chat, inbound MCP) starts a run first; it does not call tools outside one.
- **Names** are snake_case and harness-neutral. Prompts and results use the bare name. An adapter may namespace a tool for its harness (the Claude Agent SDK shows `mcp__substation__finish`) as long as the model can still match the bare name.
- **The description the model sees is compiled by the engine.** It is the action's `description` followed by a note on its policy: for `propose`, "Calling this creates a proposal: nothing changes until a person approves it."; for `dynamic`, that the app's rules decide each call and the result says which. Adapters do not add notes of their own. A `dynamic` action's description should still say when the agent should split a call (AGENTS.md rule 15).
- **The schema** is the JSON Schema of the action's zod input (`inputJsonSchema`). Adapters convert it to their harness's format; they do not edit it.
- **The model-facing text of a result is the engine's.** `ToolResult.text` is what the model sees. Adapters send it verbatim and flag `denied` and `error` results as errors where their harness can.
- **The ask slot.** A harness with its own way of asking the user (AskUserQuestion in the Claude Agent SDK, `clarify` in Hermes) names it at claim: `POST /runs/claim { harness, ask: "AskUserQuestion" }`. Then `request_approval` is left out of the tools, the prompt says to ask with that tool and that the answer comes back in its result, and the adapter maps the tool to `requestApproval` (AGENTS.md rule 11). A harness with no such tool (Pi) leaves `ask` out and gets `request_approval`, followed by `finish needs_input` and a continuation run.
- **Reading more** is a read-only action (`read_document`), never a bigger context.

## 3. How event input reaches the prompt, and how much

- **Inputs are events.** A run has one or more input events (`Run.inputs`, oldest first; the first is `Run.trigger`). The package carries them as `inputs: LogEvent[]`.
- **The `user` message** lists them, one line each: time, who, `<type>.<change>`, the artifact, and the event's `meta` (which holds only small scalars). With several, it says to handle all of them in this run. Events carry no content (BRIEF.md: the log references details, it does not copy them), so what was said comes from the resolvers.
- **Resolvers get every input** (`ResolverContext.inputs`, and `trigger` = the first) and return what the agent needs to start: the artifact the input is about in full, its neighbours as a list it can open with a read tool.
- **Budget.** Each context section is cut at the resolver's `maxChars` (default 12 000 characters). A cut ends with `[… N more characters cut. Use a read tool for the rest.]` and is noted in the run's detail. The context is a starting point, not everything there is.

## 4. How several inputs are queued

- **Group.** An interaction may say which events belong together: `trigger.group: (event) => ArtifactRef`, e.g. the comment's thread. The default is the event's own artifact, so every event gets its own run.
- **Coalesce.** An event whose interaction and group match a run that is still `queued` joins that run as one more input (up to 10). It does not start a second run.
- **Serialize.** A queued run is not claimed while another run of the same interaction and group is `running` or `awaiting_approval`. Events that arrive during a run therefore wait and go together into the next run, which sees what the first one did.
- **Mid-run input, opt-in, at finish.** A harness that can give its agent a new user message in the same run claims with `midRun: true`. An event whose interaction and group match such a run while it is `running` or `awaiting_approval` (and no run of the group is queued) joins it as a *pending* input instead of waiting for the next run. A running agent is never interrupted: the input reaches it when it calls finish with outcome `done`. The engine refuses that finish once (`status: "error"`, `code: "new_input"`), and the result's `text`, compiled by the engine, carries the new events and the context sections that changed since the run's prompt (its resolvers run again with every input). The agent handles it and calls finish again. When the harness itself ends a run the model left without finish, it gives that `text` to the agent as the next user message of the same conversation (Pi: another prompt; the Claude Agent SDK: the next message of its streaming input; Hermes: another turn with the history). Pending input the agent never saw (the run ended `failed` or `needs_input`, was cancelled or timed out) becomes a queued run of the group, as without `midRun`. A harness whose loop always stops at finish (the NeMo Agent Toolkit) does not claim with `midRun`.
- A run that ended `needs_input` does not hold its group. The answer starts a continuation run in the same group, which queues like any other.

## Out of scope here

Interrupting a running agent with new input (steering), prompt caching hints, token-based budgets (characters are what we can count without a model), and a tool catalog route for external agents.
