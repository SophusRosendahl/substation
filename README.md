<p align="center">
  <img src="docs/assets/substation.svg" alt="Substation: your Agent OS in a box. The model is the power plant, the harness is the line that brings its power in, Substation steps it down, protects and distributes, and the outlets are the places in your app where the agent works." width="100%">
</p>

<p align="center">
  <a href="https://github.com/SophusRosendahl/Dialogue/actions/workflows/ci.yml"><img src="https://github.com/SophusRosendahl/Dialogue/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue" alt="Apache 2.0 license"></a>
</p>

# Substation: your Agent OS in a Box

An agent that answers in text leaves the work to you. It tells you who could cover Thursday's shift; you still open the schedule and move it. The work lives in your app's own objects: the shift, the ticket, the clause in the contract.

Substation lets the agent work on those objects itself: through your app's own functions, under your app's own rules, where your users can see it and stop it.

Think of electricity. The model is the power plant. The harness (Pi, the Claude Agent SDK, Hermes, the NVIDIA NeMo Agent Toolkit) is the line that brings the power in. Nobody wires a power line to a toaster. In between stands a substation: it steps the power down to something a building can use, trips a breaker when something is wrong, and feeds every outlet in the house. Substation is that part for your app, and you build it once.

![A café's week of shifts on a grid. The agent has covered Thursday for Maria. A swap it suggested sits in Aisha's row as a dashed block with Accept and Reject, and every call the agent made is listed beside the chat.](docs/assets/shifts.png)

The manager wrote one sentence in the chat, and a block moved on the grid. Then a note on a shift, and the agent's suggestion waits as a dashed block, because taking a shift from someone who can work it is the manager's call.

## Try it

Needs Node 22.13 or newer. No API key and no cloud service: a mocked model plays the agent, and everything runs on your machine.

```bash
git clone https://github.com/SophusRosendahl/Dialogue.git substation && cd substation
npm install
npm run dev
```

Open http://localhost:5173 and try these, in order:

| Where | Write | What happens |
| --- | --- | --- |
| The chat | `Maria is out Thursday, cover her shift` | **Applied.** The agent marks Maria off, checks who is free, and gives her shift to Jonas |
| The notes of Jonas's Tuesday evening shift | `@agent find someone to swap` | **Proposed.** Jonas can still work it, so the change waits for you: a dashed block with Accept and Reject |
| The notes of the open Saturday evening shift | `@agent give this one to Lena anyway` | **Refused.** Lena would be over her hours. The agent says who could take it |

For real answers, copy `examples/shifts/.env.example` to `.env` there and set one API key (Anthropic, OpenAI, Gemini, or Alibaba Cloud for Qwen).

## How little it takes

An app meets Substation in four places. These are from the demo you just ran ([`examples/shifts`](examples/shifts)).

**A tool** is one of your app's own functions, with a policy. This one policy made all three outcomes above:

```ts
export const assignShiftTo = defineAction({
  name: "assign_shift",
  description: "Give a shift to a person, or open it with person: null. …",
  input: assignment.extend({ shiftId }),
  target: () => "schedule:week",
  policy: ({ shiftId, person }) => {
    const shift = getShift(shiftId);
    const problem = person ? whyNot(shift, person) : undefined;                    // the café's hard rules
    if (problem) return { decision: "deny", reason: problem };
    const held = shift.person && !getPerson(shift.person).off.includes(shift.day); // someone has it and can work it
    return held ? { decision: "propose" } : { decision: "auto" };
  },
  execute: ({ shiftId, person }) => assignShift(shiftId, { person }),              // the function a person's change uses
});
```

**An interaction** says what wakes the agent, what it reads, and what it may use:

```ts
export const scheduleChat = defineInteraction({
  name: "schedule.chat",
  trigger: { on: "schedule.messaged" },
  context: [request, schedule],
  instructions: "You keep a café's weekly shift schedule for its manager. …",
  actions: [findAvailable, assignShiftTo, markTimeOff, replyInChat],
});
```

**The server** is one object: your pages, your API, the engine and the agent's worker on one port.

```ts
export const os = new AgentOS({ interactions: Object.values(interactions), api }); // agent/os.ts
await os.serve({ app: import.meta.dirname });                                       // server.ts
```

**The page** wraps the saves it already has, and draws what the agent wants to do:

```tsx
const actions = useAgentic("schedule:week", { messaged: (body: string) => api.message(body) }, { onChange: reload });
const { proposals, approve, reject } = useProposals("schedule:week");
```

## What you get

- **A breaker on every call.** The engine checks each tool call against its policy: apply it, hold it for a person, or refuse it. Not the model, not the harness, not the page.
- **Proposals that do not block.** What needs approval waits where it belongs in your page; the agent carries on. If the data moved on meanwhile, the proposal is marked stale instead of applied.
- **Questions.** The agent can ask before it acts. The question waits in the log, for a minute or a week, and the answer continues the work.
- **One log.** People's changes and the agent's, in one append-only record, with every run's prompt and calls.
- **Any harness, any model.** Four harnesses today, in TypeScript and Python, behind one HTTP contract. Swap one for another and your app does not change.
- **Rules your users set.** A policy is a function, so it can read what people decided in your app: "edits to §12 need approval".

Substation is not an agent loop and never calls a model. It is the part in between.

## Where next

| | |
| --- | --- |
| [**The shifts story**](docs/tutorials/shifts.md) | The demo above, built up in fifteen minutes |
| [**The stories**](docs/tutorials/README.md) | Four short ones on a ticket tracker: tag the agent, set a limit, let it ask, bring it to your own app |
| [**Examples**](examples) | Four complete apps: shifts, tickets, documents with tracked changes, quotes in signed-off steps |
| [**Demos**](demos) | A notebook that builds an app from an empty folder, cell by cell |
| [**Guide**](docs/guide.md) | Building an app, start to finish |
| [**Harnesses**](docs/harnesses.md) | The run lifecycle, the HTTP routes, writing an adapter |
| [**AGENTS.md**](AGENTS.md) | For coding agents working in this repo, with the rules and a map |

## Status

A v0 preview. The packages are not on npm or PyPI yet: to build on Substation today, clone the repo and copy [`examples/tickets`](examples/tickets) to a new folder under `examples/`, where the workspace links the packages. The HTTP contract is versioned, and will change before 1.0.

## License

[Apache License 2.0](LICENSE). Contributions are accepted under the same license.
