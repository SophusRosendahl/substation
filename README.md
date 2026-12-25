<p align="center">
  <img src="docs/assets/substation.svg" alt="Substation: your Agent OS in a box. Without it, every part of your app (a chat, a comment, a shift, a ticket) is wired separately to every agent harness: sixteen connections. With it, each part and each harness connects once to Substation, which checks a policy on every call and keeps one event log." width="100%">
</p>

<p align="center">
  <a href="https://github.com/SophusRosendahl/substation/actions/workflows/ci.yml"><img src="https://github.com/SophusRosendahl/substation/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue" alt="Apache 2.0 license"></a>
</p>

# Substation: your Agent OS in a Box

Substation makes your web app agent-native: what people do in your front end reaches an AI agent, and the agent acts in your front end and your back end. Four things get easy:

- **Connecting front-end interactions to the agent and your back end.** Wrap the saves your page already has; say which changes wake the agent and which of your functions it may call.
- **Writing and configuring prompts.** Substation writes the generic parts. You add what your app wants, as cases of input and right output, in one file.
- **Evals.** The same file is the test: each case is played on the model, and you see whether the agent did what you wrote.
- **Switching harnesses and models.** Pi, the Claude Agent SDK, Hermes, the NVIDIA NeMo Agent Toolkit, and any model behind them. One setting; your app does not change.

## The problems it removes

If you are building an agentic operating system, where agents work across your front end and your back end on the same things your users work on, you will meet these:

- **Every part of the app gets wired to the agent separately.** The chat, the comment box, the button on a ticket: each one its own prompt, its own tool list, its own glue code.
- **The rules live in prompts.** What the agent may change, and what needs a person's yes, is written as instructions the model can ignore.
- **Nobody can see what the agent did.** Its changes are scattered over your tables, with no record of why, and no way for a user to stop one before it lands.
- **You are tied to one harness.** Moving from one agent SDK to another means rewriting the integration.
- **You cannot tell whether it behaves.** A prompt change that fixes one case breaks another, and you find out from a user.

Substation is one layer in between. Each part of your app connects to it once, and so does each harness. It checks every call the agent makes against your rules (apply it, hold it for a person, or refuse it) and keeps people's changes and the agent's in one log.

## Try it

This is the developer's side: what you write, and the loop you work in. Needs Node 22.13 or newer. No API key and no cloud service: a mocked model plays the agent, and everything runs on your machine.

```bash
git clone https://github.com/SophusRosendahl/substation.git && cd substation
npm install
```

Or with nothing to install: [![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?quickstart=1)

An app meets Substation in five places. These are from [`examples/shifts`](examples/shifts), a café's weekly schedule.

**A tool** is one of your app's own functions, with a policy. This one policy decides each call: applied, held for the manager, or refused:

```ts
export const assignShiftTo = defineTool({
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
  tools: [findAvailable, assignShiftTo, markTimeOff, replyInChat],
});
```

**The server** is one object: your pages, your API, the engine and the agent's worker on one port.

```ts
export const os = new AgentOS({ interactions: Object.values(interactions), api }); // agent/os.ts
await os.serve({ app: import.meta.dirname });                                       // server.ts
```

**The page** wraps the saves it already has, and draws what the agent wants to do:

```tsx
const agent = useAgentic("schedule:week", { messaged: (body: string) => api.message(body) }, { onChange: reload });
const { proposals, approve, reject } = useProposals("schedule:week");
```

**The intent file** says what should happen, by example. `npm run intent` writes it with every input type and the tools allowed for it; you add the cases:

```yaml
schedule.noted:                                   # a note on a shift that tags @agent
  cases:
    - input: "@agent give this one to {person} anyway"
      output:
        - assign_shift: { shiftId: "{shift}", person: "{person}" }
          result: refused
      note: Leave the shift as it is. Say in a note why it was refused and who could take it instead.
      try:
        - { shift: sat_evening_counter, person: Lena }
```

The agent's instructions are written from the cases, and the eval plays each `try` row.

**The loop** you work in:

```bash
npm run dev                        # the app on http://localhost:5173, your changes reloaded
npm run check                      # is every agent wired correctly? Errors come with the fix
npm run eval -w shifts -- --mock   # play the cases on the mocked model; drop --mock to use your key
SUBSTATION_HARNESS=claude-agent npm run dev   # another harness (pi, claude-agent, hermes, nat), same app
```

For a real model, copy `examples/shifts/.env.example` to `.env` there and set one API key (Anthropic, OpenAI, Gemini, Fireworks, or Alibaba Cloud for Qwen). Then change something: add a case to [`examples/shifts/agent/intent.yaml`](examples/shifts/agent/intent.yaml), or a rule to the policy in [`agent/tools.ts`](examples/shifts/agent/tools.ts), and run the eval again.

## See what you can build

![A contract in a document editor. The agent's edit to the liability clause sits in the text as a tracked change, struck through in red and inserted in green. Beside it, a card with the suggested change and Accept and Reject, and the comment that tagged the agent with its reply.](docs/assets/documents.png)

A lawyer selected a clause and wrote one comment. The agent read the playbook and its edits wait in the contract as tracked changes, because this document's rules say edits need approval.

Four complete apps, each started from the repo root:

| App | Start | What it shows |
| --- | --- | --- |
| [**Documents**](examples/documents) | `npm run dev:documents` | The agent's edits as tracked changes, under approval rules your users set per section. Select "two (2) times" in §7 and comment `@agent align this with our liability cap in the playbook` |
| [**Shifts**](examples/shifts) | `npm run dev` | One policy that applies, proposes or refuses. Write `Maria is out Thursday, cover her shift` in the chat |
| [**Tickets**](examples/tickets) | `npm run dev:tickets` | The shortest app. Comment `@agent take this one` on a ticket |
| [**Quotes**](examples/quotes) | `npm run dev:quotes` | Work in steps that people sign off |

## What you get

- **A policy check on every call.** The engine checks each tool call against its policy: apply it, hold it for a person, or refuse it. Not the model, not the harness, not the page.
- **Proposals that do not block.** What needs approval waits where it belongs in your page; the agent carries on. If the data moved on meanwhile, the proposal is marked stale instead of applied.
- **Questions.** The agent can ask before it acts. The question waits in the log, for a minute or a week, and the answer continues the work.
- **One log.** People's changes and the agent's, in one append-only record, with every run's prompt and calls.
- **Any harness, any model.** Four harnesses today, in TypeScript and Python, behind one HTTP contract. Swap one for another and your app does not change.
- **Rules your users set.** A policy is a function, so it can read what people decided in your app: "edits to §12 need approval".
- **Intent and evals in one file.** For each kind of input, cases of what a person writes and what the agent should do. The agent's instructions are written from them, and `npm run eval` plays them on your model.

Substation is not an agent loop and never calls a model. It is the part in between.

## Where next

- **Learn it:** [the tutorials](docs/tutorials/README.md), short walkthroughs that go from tagging the agent to bringing it into your own app.
- **Look it up:** [the guide](docs/guide.md), everything about building an app, start to finish.
- **Building with a coding agent?** Point it at [`packages/engine/AGENTS.md`](packages/engine/AGENTS.md).

## Status

A v0 preview, on npm:

```bash
npm install @substation-ai/engine @substation-ai/react
```

`@substation-ai/engine` is the server side (`AgentOS`, the define helpers, the `substation` command); `@substation-ai/react` is the page side. The HTTP contract is versioned, and will change before 1.0.

## License

[Apache License 2.0](LICENSE). Contributions are accepted under the same license.
