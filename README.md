<p align="center">
  <img src="docs/assets/hero.svg" alt="On the left, a stack of your app's components: comment threads, document edits, task tickets and workflow steps. In the middle, Substation, your Agent OS in a Box. On the right, your agents, in two boxes. Harnesses: Pi, the Claude Agent SDK, Hermes and the NeMo Agent Toolkit. Models: Claude, GPT, Gemini, Qwen, Kimi, or any on Fireworks. Wires connect both sides to Substation." width="100%">
</p>

<p align="center">
  <a href="https://github.com/SophusRosendahl/substation/actions/workflows/ci.yml"><img src="https://github.com/SophusRosendahl/substation/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue" alt="Apache 2.0 license"></a>
</p>

# <img src="docs/assets/sparky.svg" alt="" width="40" align="top"> Substation: add AI agents to your app, with less code

Your users write `@agent` in a comment, on a ticket or in a document. The agent does the work right there, and people accept or reject what it suggests.

![A contract in a document editor. The agent's edit to the liability clause sits in the text as a tracked change, struck through in red and inserted in green. Beside it, a card with the suggested change and Accept and Reject, and the comment that tagged the agent with its reply.](docs/assets/documents.png)

*Write a comment, tag `@agent`, and its suggestion appears in the text for you to accept. This is the [Documents example](examples/documents), built with Substation.*

## Why Substation

Calling a model is the easy part. Everything around it is the work, and you redo it for every feature. Substation does that part, so you can:

- **Write and maintain less code.** [43 lines](docs/your-own-app.md) give an app you already have a working agent. Triggers, approvals, live updates and history are included.
- **Easily test harnesses, models and providers.** Change a setting, not your app. Runs on Pi, the Claude Agent SDK, Hermes and the NVIDIA NeMo Agent Toolkit ([which models run where](docs/guide.md#which-models-run-on-which-harness)).
- **Keep your evals from drifting.** Evals are linked to your components, tools and triggers. Change one, and `substation check` names every eval that no longer fits.

You say what the agent may do and what wakes it. The function that does the work is your own:

```ts
const updateTicket = defineTool({
  name: "update_ticket",
  description: "Change the status of a ticket.",
  input: z.object({ ticketId: z.string(), status: z.enum(["todo", "done"]) }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  policy: "propose", // a person accepts it first
  execute: ({ ticketId, status }) => changeTicket(ticketId, { status }), // your function
});

defineInteraction({
  name: "ticket.mention",
  trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true }, // a comment with @agent
  context: [ticket], // what the agent reads first
  instructions: "Do what the newest comment asks.",
  tools: [updateTicket],
});
```

It is for web apps in React and TypeScript where the agent works on the same things as your users. If you only want a chat box, you don't need it.

## Try example apps

Three toy apps showing what you can build. Needs Node 22.13 or newer. No API key and no cloud service needed: a scripted agent can play the agent, and everything runs on your machine.

```bash
git clone https://github.com/SophusRosendahl/substation.git && cd substation
npm install
```

You can run these in two ways: with the scripted agent, or with a real model and your API key (typed hidden, saved in the app's git-ignored `.env`). Pick an app below and run its start command: it asks which one you want, then ends with the address to open and what to try there.

| App | Start | Try this |
| --- | --- | --- |
| [**Documents**](examples/documents) | `npm run dev:documents` | Highlight "two (2) times" in §7, right-click, and comment `@agent cap liability at one year's fees, here and in §12`. The agent's edits arrive as tracked changes |
| [**Tickets**](examples/tickets) | `npm run dev:tickets` | Set a ticket's owner to **Agent**. It does the work in a Markdown file and moves the ticket to Done. On another ticket, comment `@agent close this`: that waits for your approval |
| [**Quotes**](examples/quotes) | `npm run dev:quotes` | Crumb & Co. rents out food trucks, and Mia turns 8. A guide walks you through her quote: the agent plans the party step by step, asks for what is missing, and you sign off each step |

## In your own app

Open your app in Claude Code, Cursor or another coding agent, and paste this, with your own words in the brackets:

> Add an AI agent to this app with Substation. Install `@substation-ai/engine`, `@substation-ai/react` and `zod`, then run `npx substation guide` and follow it.
>
> When I write @agent in a **[comment on an order]**, it should read the **[order]**, answer in a comment, and suggest changes that I accept or reject on the page.
>
> Keep the app working as it does now. Write two or three cases in `agent/intent.yaml`, run `npx substation check` and `npx substation eval --mock`, and tell me how to try it.

It works for a React app built with Vite, with an Express server or none, and needs no API key to try: a scripted agent plays your cases with your own functions. Rather do it by hand? [Four steps](docs/your-own-app.md).

## Tutorials

Four notebooks, to run cell by cell. Each builds on a new example, and a scripted agent plays along until you add your own key.

Each button opens that notebook in your browser, with everything installed. The first start takes a few minutes; if it asks for a kernel, pick **Deno**.

| | Notebook | What you learn | In your browser |
| --- | --- | --- | --- |
| 1 | [**Build a document reviewer**](tutorials/1-build-a-document-reviewer.ipynb) | Build a contract page in React, connect it to Substation, and add an agent that suggests changes for you to accept | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/1-build-a-document-reviewer/devcontainer.json) |
| 2 | [**Switch the harness**](tutorials/2-switch-the-harness.ipynb) | Build a team chat, run its agent on Pi and on the Claude Agent SDK, and see how a harness works with Substation | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/2-switch-the-harness/devcontainer.json) |
| 3 | [**From intent to action**](tutorials/3-from-intent-to-action.ipynb) | Say what you want by example. A policy decides what is applied, what waits for approval and what is refused | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/3-from-intent-to-action/devcontainer.json) |
| 4 | [**Test the agent, then swap what runs it**](tutorials/4-evals-and-swaps.ipynb) | Turn those examples into evals, break something and see them catch it, then change the harness and the model | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/4-evals-and-swaps/devcontainer.json) |

To run them on your own machine: `npm run tutorials` ([what you need](tutorials/README.md#run-them)).

## Templates

Substation comes with templates: ready-made parts that many agent apps need. You give a template your data and your functions. It never keeps your data.

- **For the page:** a comment pane, accept and reject, tracked changes in a text, the agent's questions and status, and more. See [`@substation-ai/react`](packages/react/README.md).
- **For the agent:** working with text documents, comment threads, and work in steps that people sign off. See [`@substation-ai/kits`](packages/kits/README.md).

The core of Substation is the event log, tools, policies, interactions and approvals. Templates are built on top of it, and you can use, swap or skip them.

## Documentation

- [Bring it to your own app](docs/your-own-app.md): four steps, by hand or with your coding agent.
- [Common questions](docs/questions.md): databases, Next.js, failures, and what is not there yet.
- [The guide](docs/guide.md): the reference for everything you write.
- [All the docs](docs/README.md), also for connecting a harness.

Want to help? Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[Apache License 2.0](LICENSE). Contributions are accepted under the same license.
