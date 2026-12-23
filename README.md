<p align="center">
  <img src="docs/assets/banner.svg" alt="agentos: build your agentic operating system, with documents, comments and tasks where people and agents work together. A comment tags the agent, which proposes a tracked change that a person accepts. Runs on Pi, the Claude Agent SDK, Hermes and the NVIDIA NeMo Agent Toolkit." width="100%">
</p>

<p align="center">
  <a href="https://github.com/SophusRosendahl/Dialogue/actions/workflows/ci.yml"><img src="https://github.com/SophusRosendahl/Dialogue/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/status-v0%20preview-orange" alt="Status: v0 preview">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue" alt="Apache 2.0 license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522.13-339933" alt="Node 22.13 or newer">
  <img src="https://img.shields.io/badge/TypeScript%20%2B%20Python-clients-3178c6" alt="TypeScript and Python clients">
</p>

<p align="center">
  <a href="#try-it-in-a-minute">Try it</a> ·
  <a href="#you-write-the-interactions">Write an interaction</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="AGENTS.md">For coding agents</a>
</p>

**The world is moving from standalone agents to agentic operating systems: digital workspaces where people and agents work side by side.** Leading products and scale-ups are already built this way. agentos is the toolkit for building your own.

Connect the agent harness you already use to ready-made UI and agent modules, and build:
- **Document editors for people and agents.** The agent's edits arrive as tracked changes that a person accepts.
- **Comment panes where you tag the agent** (`@agent`) to make it work, and watch it work live.
- **Ticket and task systems with a native agent connection.** The agent picks up tickets, moves them along, and hands work back to people.

Under the hood, every agent action goes through tools the engine checks against policy and lands in one event log. Your users' approval rules decide what the agent may do on its own. Four harnesses work today (Pi, the Claude Agent SDK, Hermes and the NVIDIA NeMo Agent Toolkit), with more coming.

![The contract-review demo: someone selects §7 and tags the agent in a comment. The thread shows the agent's steps live, its edits to §7 and §12 appear as tracked changes, and Accept applies both.](docs/assets/demo.gif)

In the demo, someone types `@agent align this with our liability cap` in a comment. The agent reads the playbook, proposes edits to §7 and §12 as tracked changes, and replies in the thread. **Steps** shows each call it made and what the policy decided. Nothing in the contract changes until a person clicks **Accept**.

agentos is not an agent loop. A harness runs the agent; agentos is the plumbing around it:

| | |
| --- | --- |
| **Triggers and context** | App events become runs, with the artifact, its thread and its neighbours compiled into one prompt that every harness gets word for word. |
| **Policy in the engine** | Every tool call is checked: `auto`, `propose`, `deny`, or your users' own approval rules. Never left to the harness. |
| **Proposals, not surprises** | Changes that need approval wait for a person; the agent moves on. Stale proposals are marked with the reason. |
| **One event log** | Human and agent changes in one append-only log, with every run's prompt and calls kept for replay. |
| **Live UI** | React hooks and components for the agent's activity: status, steps, tracked changes, questions. |
| **Your harness** | Pi and the Claude Agent SDK (TypeScript), Hermes and the NVIDIA NeMo Agent Toolkit (Python). |

## Try it in a minute

Needs Node 22.13 or newer (the engine uses `node:sqlite`). No API key and no cloud service: a mocked model plays the agent, and everything runs on your machine. A key that is only exported in your shell is not used.

```bash
git clone https://github.com/SophusRosendahl/Dialogue.git agentos && cd agentos
npm install
npm run dev
```

Open http://localhost:5173: a small ticket tracker ([`examples/tickets`](examples/tickets), about 300 lines). Open a ticket and comment **`@agent take this one`**. The agent moves the ticket to *in progress* and assigns it to itself, comments with what it did, then moves it to *in review* and assigns it back to you. Its progress shows on the ticket while it works. It never closes a ticket: the engine refuses `done`, so only a person moves it there.

That is the whole idea: tag the agent on a piece of work and it does the work, through tools the engine checks, with every change in one log.

### Documents, approval rules and tasks: contract review

`npm run dev:contract` starts the larger demo. Open http://localhost:5173, select text in §7, and try these:

| Comment | What happens |
| --- | --- |
| `@agent align this with our liability cap in the playbook` | Edits to §7 and §12 as tracked changes, plus a reply. **Accept** applies both. |
| `@agent ask first: align this with our liability cap in the playbook` | The agent asks *rewrite or just flag?* with buttons. Your answer starts a continuation run. |
| The first comment again, with **Edit directly** picked under the box | No tracked changes: the edits apply at once (no rule covers them) and the agent replies with what it changed. Rules still win: one that needs approval turns it back into a suggestion. |
| Set *Never allow* on §12 under **Approval rules**, then ask again | The engine refuses the edit and tells the agent which rule refused it. The agent tells you. |

Then open **Tasks** and use the ticket *Check the Northwind MSA against our playbook*:

| Comment on the ticket | What happens |
| --- | --- |
| `@agent take this one` | The agent moves the ticket to *In progress* and assigns it to itself. It reads the contract and the playbook, then moves the ticket to *Ready for review* and assigns it back to you, with a comment on what it found. Every change shows in the ticket's activity. |
| `@agent create the follow-ups and assign them` | The agent creates three sub-tasks under the ticket: two for you and one for Alex (Finance). They show with an *Agent* badge, and under *My tasks*. The ticket moves to *Ready for review*, back to you, so you check the split. The agent never closes a ticket: only a person moves it to *Done*. |

### A workflow in steps: quotes

`npm run dev:quotes` starts the second demo: a quote from a small furniture catalogue, made in three steps. The agent does a step; you sign it off before it starts the next.

1. **New quote → Use the example email → Send to agent.** The agent fills the intake fields from the email, each with its source, live. The delivery address is missing, and its summary says so.
2. Comment `@agent the delivery address is Storgata 12, 0155 Oslo`: the agent fills that field only and sends the step back. **Approve** starts *Products and prices*.
3. The agent picks products and offers the desks at 18% off. Over 15%, so the offer needs Lena (sales manager) too: switch to her under **You are**. Or comment `@agent make the desk discount 15%`, and only you sign off.
4. The agent makes the quote PDF (pdf-lib) and drafts the email to the customer. Approve, and the quote is done.

To use a real model, copy the demo's `.env.example` (in `examples/tickets`, `examples/contract-review` or `examples/quotes`) to `.env` there and add one API key (Anthropic, OpenAI, Gemini or Alibaba Cloud for Qwen). Without a key, the mocked model knows only these scripted requests, and it says so for anything else. `AGENTOS_HARNESS=claude-agent` runs the same demos on the Claude Agent SDK instead of Pi, `AGENTOS_HARNESS=hermes` on Hermes Agent and `AGENTOS_HARNESS=nat` on the NVIDIA NeMo Agent Toolkit, both in Python (they need [uv](https://docs.astral.sh/uv/)).

## Build your first agentic app: the notebook

[`notebooks/build-an-agentic-app.ipynb`](notebooks/build-an-agentic-app.ipynb) builds a ticket tracker on agentos, cell by cell, in TypeScript (Deno's Jupyter kernel). It reads well on GitHub with its saved outputs and screenshots, and `npm run notebook` opens it in JupyterLab to run yourself:

1. **A plain React app**: Vite, React and an API, with no agent.
2. **`new AgentOS({ harness, model, apiKey, api })`**: the event log, the harness and the model in one object. `useAgentic` connects the ticket page to it, and `os.serve()` opens the app in the notebook.
3. **Tag @agent.** Nothing handles the comment yet, so AgentOS sets up a starter: the agent reads the ticket through your API and answers.
4. **Tools.** `os.tools(updateTicket, commentOnTicket)`, each a `defineAction` with a policy: the agent takes the ticket and hands it back in review.

The notebook installs what it needs (Node 22.13+, the packages, uv for the Python harnesses), and you pick the harness and the model in one cell. With no key in `notebooks/.env`, a scripted stand-in plays the agent. CI runs it on all four harnesses.

```ts
const os = new AgentOS({ harness: "pi", model: "anthropic/claude-sonnet-4-6", apiKey, api });
await os.serve({ app: "my-tickets" });   // your React app, your API and the agent, on one port
os.tools(updateTicket, commentOnTicket); // what the agent may do, each with a policy
os.add(myInteraction);                   // when it wakes and what it reads, once the starter is not enough
```

## You write the interactions

```ts
// agent/actions.ts: ready-made agent modules on your app's data
export const comments = commentThreads(commentStore, { documents });
export const docs = textDocuments(documents, { docOf: comments.docOf, rules: rulesFor, fallback: comments.editMode });

// agent/interactions.ts: what triggers the agent, what it sees, what it may do
export const commentMention = defineInteraction({
  name: "comment.mention",
  trigger: comments.trigger,                                // an @agent comment, grouped by thread
  context: [comments.thread, docs.document, docs.related],  // what the agent reads first
  instructions: comments.instructions,
  actions: [docs.readDocument, docs.proposeEdit, comments.replyToThread],  // tools, each with a policy
});
```

For anything the kits don't cover, write your own with `defineAction` and `defineResolver`.

Export an interaction and the engine runs it. The rest is your app as usual:
- its data;
- its API (`appApi` from `@agentos/engine`: routes, not a router), whose routes record people's changes with `os.record()`;
- `agent/os.ts`, `new AgentOS({ interactions, api })`, and a two-line `server.ts` that calls `os.serve()`: pages, API, engine and the agent's worker, in development and in production.

`npm run check` tells you when something doesn't line up. When a run does something you didn't expect, open **Steps** under the comment: it lists every call with its input, the policy's decision and its reason, and `npm run replay <runId>` runs it again against the mocked model.

## How it works

![How agentos works: a human change is recorded in the event log, a matching interaction queues a run, a harness claims it and calls policy-checked tools, and proposals stream back to the app for approval.](docs/assets/how-it-works.svg)

- **An event is a change to an artifact.** Reads, progress and tool calls go in the run's detail, not the log. The log stores refs, not content.
- **The engine enforces policy, never the harness.** Each action is `auto`, `propose`, `deny`, or a function that reads your data, such as your users' approval rules. The engine runs the check on every call, and again when someone accepts.
- **Proposals never block.** The agent moves on. A proposal whose text changed underneath it is marked `stale`, with the reason.
- **Edits target exact quotes, not positions.** A quote that no longer matches fails with an error that says how to fix it.

## Two kinds of approval

<img align="right" width="420" src="docs/assets/rules.png" alt="The Approval rules page: per document or section, Apply directly, Ask for approval, or Never allow.">

- **Proposals:** a human approves an action's *effect*. The action has `policy: "propose"`, or a policy function returns `propose`, for example from your users' rules. The agent never waits.
- **Approval requests:** the agent *asks first*. The engine stores the request and shows it. The harness pauses and resumes in its own way (`client.requestApproval()`). The Claude Agent SDK's AskUserQuestion and Hermes's clarify wait in the run. Pi and the NeMo Agent Toolkit give the model no way to pause, so the agent calls the built-in `request_approval` tool and ends the run `needs_input`. The answer starts a continuation run.

The details are in [`docs/BRIEF-approvals.md`](docs/BRIEF-approvals.md).

## What the agent sees

The engine, not the harness, writes everything the model reads: the system prompt (instructions, how to ask, one section per resolver), the user message (the events that started the run), each tool's description with its policy note, and each tool result's text. Every harness gets the same words, and the prompt is stored in the run's **Steps**. Events about the same thing are grouped: comments in one thread join a queued run, and runs of one group go one at a time. A follow-up comment while the agent works reaches the running agent when it tries to finish, on harnesses that can take another message mid-run (Pi, the Claude Agent SDK, Hermes); on the others it starts the next run. The contract is [`docs/BRIEF-agent-interface.md`](docs/BRIEF-agent-interface.md).

<br clear="right">

## Where to read next

- **Coding agents:** [`AGENTS.md`](AGENTS.md), loaded by Claude Code through `CLAUDE.md`. It has the layout, the rules, and a step-by-step recipe for adding an interaction.
- **Developers:** [`docs/guide.md`](docs/guide.md). It covers:
  - the run lifecycle;
  - writing a harness adapter;
  - adding agentos to a plain Node app;
  - approvals.
- **The demos:** [`examples/contract-review/`](examples/contract-review), built with React, Vite and shadcn/ui, and [`examples/quotes/`](examples/quotes), a workflow in steps; both on `@agentos/kits` and `@agentos/react`'s components.

## Packages

| Package | What it is |
| --- | --- |
| `@agentos/core` | The contract (`contract.ts`), `defineAction` / `defineResolver` / `defineInteraction`, `toolsFor`, `compilePrompt`, `validateRegistry`, `parseArtifact`, `formatZodError` |
| `@agentos/engine` | `new AgentOS({ harness, model, apiKey, api })` (`serve()`, `tools()`, `add()`, `record()`, `runs()`, `waitForAgent()`), `createEngine({ interactions, storage })`, `sqliteStorage()` on `node:sqlite`, `createHandler()` (Node `(req, res, next?)`), `appApi()` for the app's own routes, `serveApp()` for production (engine, API and web build on one server), and `@agentos/engine/vite` |
| `@agentos/client` | Harness client: `createClient()` with `claim()` / `callTool()` / `requestApproval()`, and `workLoop()` for workers. `@agentos/client/pi` runs a context package on Pi's agent loop (`runWithPi`); `@agentos/client/claude-agent` runs it on the Claude Agent SDK (`runWithClaudeAgent`); `@agentos/client/worker` (command `agentos-worker`) is the ready worker on any of the four harnesses (`AGENTOS_HARNESS`), with a real model when a key is set and a scripted stand-in otherwise; `@agentos/client/mock` is that stand-in |
| `agentos-client` (Python, `packages/client-py`) | The same client in Python (`Client`, `work_loop`; standard library only), `agentos_client.hermes.run_with_hermes` (Hermes Agent) and `agentos_client.nat.run_with_nat` (the NVIDIA NeMo Agent Toolkit) |
| `@agentos/kits` | Agent modules on your app's data, each with its tools, resolvers, trigger, instructions and the doors for people's changes: `textDocuments` (quote-checked edits, approval rules as policy), `commentThreads`, `taskTracker`, `workflowSteps` (the agent does a step, people sign it off, then the next starts) |
| `@agentos/react` | `AgentosBrowserClient` (works without React; `record()` sends people's changes, with retries); `AgentosProvider` (with `onNavigate`), `useAgentic` (connects an item: its saves are recorded, the agent's activity shown), components (`AgentStatus`, `Proposals`, `Questions`, `RunEffects`, `RunSteps`, `TextDocument`, `TextChange`, `EditProposals`, `AgentFields`, `MentionText`, `MentionTextarea`; default look in `@agentos/react/styles.css`) and hooks (`useProposals`, `useTextSuggestions`, `useApprovals`, `useRunStatus`, `useRun`, `useRunEffects`, `useToolCalls`, `useToolCall`, `useAgentosEvents`) |

<details>
<summary><b>Commands and environment variables</b></summary>

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the tickets demo (`examples/tickets`) with the engine and the ready worker (`@agentos/client/worker`: the harness in `AGENTOS_HARNESS`, a real model when `examples/tickets/.env` has a key, else the mocked one), in one process tree |
| `npm run dev:contract` | The same for the contract-review demo (`examples/contract-review`) |
| `npm run dev:quotes` | The same for the quotes demo (`examples/quotes`) |
| `npm run notebook` | The notebook in JupyterLab (needs Deno with `deno jupyter --install`, and uv) |
| Tag @agent on a new kind of change in dev | The dev server writes a starter agent setup into `agent/` (what the agent reads, the interaction, `agent/tools.ts` for its tools) and the agent answers |
| `npm run check` | Typechecks, then validates the registry: JSON on stdout and a one-line summary. Exits 1 on errors, for example an interaction the engine doesn't register |
| `npm test` | Runs the core, engine, client, kits and React tests. The Python tests: `cd packages/client-py && uv run --extra hermes python -m unittest discover -s tests` (or `--extra nat`) |
| `npm run e2e` | Starts each demo with the mocked model: the tickets demo (@agent on a ticket takes it and hands it back), then contract review with the approval-rule, ask-first, hero, reads, edit-directly, ticket, assign-work and follow-up scenarios over HTTP, then the quotes demo's intake, offer and PDF steps. With `AGENTOS_HARNESS=claude-agent`, `hermes` or `nat`, the same scenarios on that harness |
| `npm run replay <runId>` | Re-runs a run's interaction against the mocked model, on a copy of the current data |
| `npm run eval` | Runs the agent-DX eval (see `evals/agent-dx`) |
| `npm run build -w contract-review && npm start -w contract-review` | Runs the demo in production (`NODE_ENV=production`): the build, the API, the engine and the worker on one server, on localhost only. Before `HOST` lets anyone else reach it, give `new AgentOS({ identify })` who is calling: without it the engine trusts every request. `AGENTOS_WORKER=off` starts no worker, for one run elsewhere with `AGENTOS_URL=http://<host>:<port>/agentos agentos-worker` |

| Variable | Effect |
| --- | --- |
| `AGENTOS_HARNESS` | `pi` (default), `claude-agent` (the Claude Agent SDK; models that speak the Anthropic Messages API: `anthropic/<id>`, `alibaba/<id>` or `mock`) `hermes` (Hermes Agent) or `nat` (the NVIDIA NeMo Agent Toolkit); the last two are Python, need uv, and take OpenAI-compatible models: `alibaba/<id>`, `openai/<id>` or `mock` |
| `AGENTOS_MODEL` | `provider/model-id` or `mock`, e.g. `anthropic/claude-sonnet-4-6` or `alibaba/qwen3-max`. The default is the first API key set in the app's `.env`, else the mock. A key that is only in your shell is used only when `AGENTOS_MODEL` names its provider |
| `DASHSCOPE_API_KEY` | Alibaba Cloud Model Studio key (Qwen). `DASHSCOPE_BASE_URL` (Pi) and `DASHSCOPE_ANTHROPIC_BASE_URL` (Claude Agent SDK) pick the region; the default is Singapore |
| `AGENTOS_URL` | Where a worker finds the engine, including the mount path, e.g. `http://localhost:3000/agentos`. The Vite plugin sets it |
| `AGENTOS_WORKER` | `off`: `os.serve()` starts no worker, so you can claim runs and call tools by hand over HTTP, or run workers elsewhere |
| `AGENTOS_MOCK_DELAY_MS` | The mocked model's pause before each step (default 600; e2e and replay use 0) |
| `AGENTOS_DATA_DIR` | Where the demo keeps its SQLite files. The default is `data/` in the working directory, which is the demo's own folder with the npm scripts (`examples/tickets/data`) |
| `PORT` | Port for `npm run dev` and `npm start` (default 5173) and `npm run e2e` (default: a free one) |
| `HOST` | The address `os.serve()` listens on (default `localhost`: only this machine). agentos warns when it is another address and the OS has no `identify` |

</details>

## Status

**v0 preview.** The packages are not on npm or PyPI yet: to build on agentos today, clone the repo and add your app under `examples/` (the npm workspace links the packages), or copy `examples/contract-review` as a start. The HTTP contract is versioned (`x-agentos` header); expect it to change before 1.0.

Done: all five steps of [`docs/BRIEF.md`](docs/BRIEF.md) (contract and developer API, engine, Pi harness, example app, and the guards: `check`, replay, CI against a mocked model, the agent-DX eval), then the task tracker, the kits (with a workflow in steps and its quotes demo), the React connector, adapters for the Claude Agent SDK, Hermes and the NeMo Agent Toolkit (the last two with a Python client), the agent-interface contract, and engine authentication (`createHandler({ identify })`).

Next: published packages, runs on real models in CI, adapters for LangGraph and QM, and connectors for more web frameworks.

## License

[Apache License 2.0](LICENSE). Contributions are accepted under the same license.
