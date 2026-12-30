<p align="center">
  <img src="docs/assets/hero.svg" alt="On the left, a stack of your app's components: comment threads, document edits, task tickets and workflow steps. In the middle, Substation, your Agent OS in a Box. On the right, your agents, in two boxes. Harnesses: Pi, the Claude Agent SDK, Hermes and the NeMo Agent Toolkit. Models: Claude, GPT, Gemini, Qwen, Kimi, or any on Fireworks. Wires connect both sides to Substation." width="100%">
</p>

<p align="center">
  <a href="https://github.com/SophusRosendahl/substation/actions/workflows/ci.yml"><img src="https://github.com/SophusRosendahl/substation/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue" alt="Apache 2.0 license"></a>
</p>

# <img src="docs/assets/sparky.svg" alt="" width="40" align="top"> Substation: your Agent OS in a Box

![A contract in a document editor. The agent's edit to the liability clause sits in the text as a tracked change, struck through in red and inserted in green. Beside it, a card with the suggested change and Accept and Reject, and the comment that tagged the agent with its reply.](docs/assets/documents.png)

*Write a comment, tag `@agent`, and its suggestion appears in the text for you to accept. This is the [Documents example](examples/documents), built with Substation.*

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

The world is moving to applications where humans and AI agents work together on the same artifacts and components: comment threads, document edits, task tickets, workflow steps. These are called agent-native applications, or agentic operating systems (OS). They need a lot of plumbing between the front end, the back end and the AI agents, and the challenges include:

- **Boilerplate code to connect front-end components and interactions with prompt generation.** The chat, the comment box, the button on a ticket: each one its own prompt, its own tool list, its own glue code. That also needs to be maintained.
- **You need to write and maintain evals matching the front-end.** Agentic systems are stochastic and you need eval cases to check if your agent behaves the way you want. Connecting a new front-end feature to an agent, or rewriting a prompt, will change your eval cases. You need to keep track yourself and maintain a growing list of eval cases.
- **You get tied to one agent harness.** Moving from one agent SDK to another means rewriting the integration.

Substation accelerates your development of agentic applications in four ways:

- **Connecting front-end interactions to the agent.** Build your front-end components and interactions; declare which components to connect with an agent; say which changes wake the agent and which of your functions it may call.
- **Set up agent functions that connect to front-end and back-end.** Easily define interactions. The descriptions the agent reads are generated from your definitions.
- **Automated evals.** You wire the connections and describe the intent; Substation generates the eval file: every input, and the functions allowed for it.
- **Switching harnesses and models.** Pi, the Claude Agent SDK, Hermes, the NVIDIA NeMo Agent Toolkit, and any model behind them. One setting; your app does not change.

## Try example apps

Three toy apps showing what you can build. Needs Node 22.13 or newer. No API key and no cloud service needed: a scripted agent can play the agent, and everything runs on your machine.

```bash
git clone https://github.com/SophusRosendahl/substation.git && cd substation
npm install
```

You can run these in 2 modes: with a scripted LLM or a real LLM with API key (typed hidden, saved in the app's git-ignored `.env`). Pick an app below and run its start command: it asks which mode you want, then ends with the address to open and what to try there.

| App | Start | Try this |
| --- | --- | --- |
| [**Documents**](examples/documents) | `npm run dev:documents` | Highlight "two (2) times" in §7, right-click, and comment `@agent cap liability at one year's fees, here and in §12`. The agent's edits arrive as tracked changes |
| [**Tickets**](examples/tickets) | `npm run dev:tickets` | Set a ticket's owner to **Agent**. It does the work in a Markdown file and moves the ticket to Done. On another ticket, comment `@agent close this`: that waits for your approval |
| [**Quotes**](examples/quotes) | `npm run dev:quotes` | Crumb & Co. rents out food trucks, and Mia turns 8. A guide walks you through her quote: the agent plans the party step by step, asks for what is missing, and you sign off each step |

## Tutorials

Four notebooks, to run cell by cell. Each builds on a new example, and a scripted model plays the agent until you add your own key.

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

The core of Substation is the event log, tools, policies, interactions and approvals. Templates are built on top of it, and you can use, swap or skip them.

**For the page** (React, in [`@substation-ai/react`](packages/react/README.md)):

| Template | What it does |
| --- | --- |
| `CommentPane` | Write and read comments, and tag `@agent` |
| `Proposals` | Accept or reject what the agent suggests |
| `EditProposals` | The same for changes to a text: old words crossed out, new words next to them |
| `TextDocument` | Show a text with the agent's suggestions in it |
| `Questions` | Answer the agent's questions |
| `AgentStatus` | See if the agent is working or done, and what it did |
| `AgentFields` | A form that the agent fills in while you watch |

**For the agent** (its tools, what it reads and when it acts, in [`@substation-ai/kits`](packages/kits/README.md)):

| Template | What it does |
| --- | --- |
| `textDocuments` | Read a text and suggest changes to it |
| `commentThreads` | Act on a comment that tags `@agent`, and reply |
| `workflowSteps` | Work step by step, with your approval of each step |

## In your own app

Open your app in Claude Code, Cursor or another coding agent, and paste this, with your own words in the brackets:

> Add an AI agent to this app with Substation. Install `@substation-ai/engine`, `@substation-ai/react` and `zod`, then run `npx substation guide` and follow it.
>
> When I write @agent in a **[comment on an order]**, it should read the **[order]**, answer in a comment, and suggest changes that I accept or reject on the page.
>
> Keep the app working as it does now. Write two or three cases in `agent/intent.yaml`, run `npx substation check` and `npx substation eval --mock`, and tell me how to try it.

It works for a React app built with Vite, with an Express server or none, and needs no API key to try: a mocked model plays your cases with your own functions. Rather do it by hand? [Four steps](docs/your-own-app.md).

The reference for everything is [the guide](docs/guide.md). Building with a coding agent? Point it at [`packages/engine/AGENTS.md`](packages/engine/AGENTS.md).

## License

[Apache License 2.0](LICENSE). Contributions are accepted under the same license.
