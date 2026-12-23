<p align="center">
  <img src="docs/assets/banner.svg" alt="substation: build your agentic operating system, with documents, comments and tasks where people and agents work together. A comment tags the agent, which proposes a tracked change that a person accepts. Runs on Pi, the Claude Agent SDK, Hermes and the NVIDIA NeMo Agent Toolkit." width="100%">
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
  <a href="docs/tutorials/shifts.md">The story</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="AGENTS.md">For coding agents</a>
</p>

**The world is moving from standalone agents to agentic operating systems: digital workspaces where people and agents work side by side.** Leading products and scale-ups are already built this way. Substation is the toolkit for building your own.

Connect the agent harness you already use to ready-made UI and agent modules, and build:
- **Document editors for people and agents.** The agent's edits arrive as tracked changes that a person accepts.
- **Comment panes where you tag the agent** (`@agent`) to make it work, and watch it work live.
- **Ticket and task systems with a native agent connection.** The agent picks up tickets, moves them along, and hands work back to people.

Under the hood, every agent action goes through tools the engine checks against policy and lands in one event log. Your users' approval rules decide what the agent may do on its own. Four harnesses work today (Pi, the Claude Agent SDK, Hermes and the NVIDIA NeMo Agent Toolkit), with more coming.

![The contract-review demo: someone selects §7 and tags the agent in a comment. The thread shows the agent's steps live, its edits to §7 and §12 appear as tracked changes, and Accept applies both.](docs/assets/demo.gif)

In the demo, someone types `@agent align this with our liability cap` in a comment. The agent reads the playbook, proposes edits to §7 and §12 as tracked changes, and replies in the thread. **Steps** shows each call it made and what the policy decided. Nothing in the contract changes until a person clicks **Accept**.

Substation is not an agent loop. A harness runs the agent; Substation is the plumbing around it:

| | |
| --- | --- |
| **Triggers and context** | App events become runs, with the artifact, its thread and its neighbours compiled into one prompt that every harness gets word for word. |
| **Policy in the engine** | Every tool call is checked: `auto`, `propose`, `deny`, or your users' own approval rules. Never left to the harness. |
| **Proposals, not surprises** | Changes that need approval wait for a person; the agent moves on. Stale proposals are marked with the reason. |
| **One event log** | Human and agent changes in one append-only log, with every run's prompt and calls kept for replay. |
| **Live UI** | React hooks and components for the agent's activity: status, steps, tracked changes, questions. |
| **Your harness** | Pi and the Claude Agent SDK (TypeScript), Hermes and the NVIDIA NeMo Agent Toolkit (Python). |

## Try it in a minute

Needs Node 22.13 or newer. No API key and no cloud service: a mocked model plays the agent, and everything runs on your machine.

```bash
git clone https://github.com/SophusRosendahl/Dialogue.git Substation && cd Substation
npm install
npm run dev
```

Open http://localhost:5173: a café's weekly shift schedule ([`examples/shifts`](examples/shifts)) that a manager and an agent keep together. Try these in order:

| Where | Write | What happens |
| --- | --- | --- |
| The chat | `Maria is out Thursday, cover her shift` | The agent marks Maria off, checks who is free, and moves her shift to Jonas. Every call it made is listed under the chat. |
| The notes of Jonas's Tuesday evening shift | `@agent find someone to swap` | Jonas can still work it, so the change waits: a dashed shift in Aisha's row with **Accept** and **Reject**. |
| The notes of the open Saturday evening shift | `@agent give this one to Lena anyway` | Refused: Lena would be over her hours. The agent says who could take it. |

That is the whole idea: the agent works on your app's own objects, through tools the engine checks against your rules, with every change in one log. Its work here is blocks moving on a grid, which no chat window can give you.

For real answers, copy `examples/shifts/.env.example` to `.env` there and set one API key (Anthropic, OpenAI, Gemini or Alibaba Cloud for Qwen). A key that is only exported in your shell is not used.

## The story

[**A shift schedule you run with an agent**](docs/tutorials/shifts.md) walks through the demo you just ran, in about fifteen minutes: how the page says what people do, how the app's own functions become the agent's tools, and how one policy function makes the three outcomes above.

The parts, from that story:

```ts
// agent/tools.ts: what the agent may do, through the function a person's change goes through
export const assignShiftTo = defineAction({
  name: "assign_shift",
  description: "Give a shift to a person, or open it with person: null. …",
  input: assignment.extend({ shiftId }),
  target: () => "schedule:week",
  policy: ({ shiftId, person }) => {
    const shift = getShift(shiftId);
    const problem = person ? whyNot(shift, person) : undefined;                   // the café's hard rules
    if (problem) return { decision: "deny", reason: problem };
    const held = shift.person && !getPerson(shift.person).off.includes(shift.day); // someone has it and can work it
    return held ? { decision: "propose" } : { decision: "auto" };
  },
  execute: ({ shiftId, person }) => assignShift(shiftId, { person }),
});

// agent/interactions.ts: what wakes it, what it reads, what it is told
export const scheduleChat = defineInteraction({
  name: "schedule.chat",
  trigger: { on: "schedule.messaged" },
  context: [request, schedule],
  instructions: "You keep a café's weekly shift schedule for its manager. …",
  actions: [findAvailable, assignShiftTo, markTimeOff, replyInChat],
});

// server.ts: pages, your API, the engine and the agent's worker, on one port
const os = new AgentOS({ interactions: [scheduleChat, shiftNote], api });
await os.serve({ app: import.meta.dirname });
```

```tsx
// src/App.tsx: the page's saves, recorded as people's changes; the agent's pending changes, drawn on the grid
const actions = useAgentic("schedule:week", { messaged: (body: string) => api.message(body), /* … */ }, { onChange: reload });
const { proposals, approve, reject } = useProposals("schedule:week");
```

## More to build

- **A ticket tracker where tagging the agent on a ticket makes it do the work.** `npm run dev:tickets`, the shortest complete app. Three short walkthroughs build on it: [tag the agent](docs/tutorials/01-tag-the-agent.md), [let it act within limits](docs/tutorials/02-within-limits.md), [when it needs to ask](docs/tutorials/03-ask-first.md). [`examples/tickets`](examples/tickets)
- **A document editor where the agent's edits are tracked changes** (the recording above). `npm run dev:contract`, select text in §7 and comment `@agent align this with our liability cap in the playbook`. The people using the app set which edits need approval, on the Rules page. [`examples/contract-review`](examples/contract-review)
- **Work in steps that people sign off.** `npm run dev:quotes`: the agent fills in a quote from an email, a person approves each step, and the agent makes the PDF. [`examples/quotes`](examples/quotes)
- **Story 1 as a notebook**, from an empty folder, cell by cell: [`notebooks/build-an-agentic-app.ipynb`](notebooks/build-an-agentic-app.ipynb). It reads on GitHub with its outputs saved; `npm run notebook` runs it (needs Deno and uv).

## How it works

![How Substation works: a human change is recorded in the event log, a matching interaction queues a run, a harness claims it and calls policy-checked tools, and proposals stream back to the app for approval.](docs/assets/how-it-works.svg)

- **An event is a change to an artifact.** Reads, progress and tool calls go in the run's detail, not the log.
- **The engine enforces policy, never the harness.** Each tool is `auto`, `propose`, `deny`, or a function that reads your data, such as your users' approval rules.
- **Proposals never block.** The agent moves on; a person accepts or rejects. A proposal whose text changed underneath it is marked `stale`, with the reason.
- **The agent can ask first.** A question waits in the log until someone answers, and the answer continues the work, on every harness.
- **The engine writes what the model reads**: the prompt, the tool descriptions and the result text, the same for every harness.

## Where to read next

| | |
| --- | --- |
| Building with a coding agent | [`AGENTS.md`](AGENTS.md) (Claude Code loads it through `CLAUDE.md`) |
| Runs, harness adapters, authentication, approvals | [`docs/guide.md`](docs/guide.md) |
| Commands and environment variables | [`docs/commands.md`](docs/commands.md) |
| The packages | [`core`](packages/core/README.md) (define helpers), [`engine`](packages/engine/README.md) (`AgentOS`), [`react`](packages/react/README.md) (`useAgentic`, components), [`kits`](packages/kits/README.md) (ready-made modules), [`client`](packages/client/README.md) and [`client-py`](packages/client-py/README.md) (harnesses) |

## Status

**v0 preview.** The packages are not on npm or PyPI yet: to build on Substation today, clone the repo and add your app under `examples/` (the npm workspace links the packages), or copy `examples/tickets` as a start. The HTTP contract is versioned (`x-substation` header); expect it to change before 1.0.

Done: all five steps of [`docs/BRIEF.md`](docs/BRIEF.md) (contract and developer API, engine, Pi harness, example app, and the guards: `check`, replay, CI against a mocked model, the agent-DX eval), then the task tracker, the kits (with a workflow in steps and its quotes demo), the React connector, adapters for the Claude Agent SDK, Hermes and the NeMo Agent Toolkit (the last two with a Python client), the agent-interface contract, and engine authentication (`createHandler({ identify })`).

Next: published packages, runs on real models in CI, adapters for LangGraph and QM, and connectors for more web frameworks.

## License

[Apache License 2.0](LICENSE). Contributions are accepted under the same license.
