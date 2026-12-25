<p align="center">
  <img src="docs/assets/substation.svg" alt="Substation: your Agent OS in a box. Substation sits in the middle and connects three things: your front end (components and interactions), your back end (your functions and data), and the agent, which is a harness with an LLM behind it." width="100%">
</p>

<p align="center">
  <a href="https://github.com/SophusRosendahl/substation/actions/workflows/ci.yml"><img src="https://github.com/SophusRosendahl/substation/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue" alt="Apache 2.0 license"></a>
</p>

# Substation: your Agent OS in a Box

The world is moving applications where humans and AI agents work together and interact with the same the same artefacts and components. Comment threads, document edits, task tickets, workflow process steps. These may be referred to as agent native applications or agentic operating systems (OS). These require a lot of plumbing between front-end, back-end and AI agents - challenges may include:

- **Boiler-plate code to connect front-end components and interactions with prompt generation.** The chat, the comment box, the button on a ticket: each one its own prompt, its own tool list, its own glue code. That also needs to be maintained.
- **You need to write and maintain evals matching the front-end.** Agentic systems are stochastic and you need eval cases to check if your agent behaves the way you want. Connecting a new front-end feature to an agent, or rewriting a prompt, will change your eval cases. You need to keep track yourself and maintain a growing list of eval cases.
- **You get tied to one agent harness.** Moving from one agent SDK to another means rewriting the integration.

Substation accelerates your development of agentic applications in four ways:

- **Connecting front-end interactions to the agent.** Build your front-end components and interactions; declare which components to connect with an agent; say which changes wake the agent and which of your functions it may call.
- **Set up agent functions that connect to front-end and back-end.** Easily define interactions. The descriptions the agent reads are generated from your definitions.
- **Automated evals.** You wire connections and describe intent, substation generates the eval file: every input, and the functions allowed for it.
- **Switching harnesses and models.** Pi, the Claude Agent SDK, Hermes, the NVIDIA NeMo Agent Toolkit, and any model behind them. One setting; your app does not change.

## See it

Four toy apps showing what you can build. Needs Node 22.13 or newer. No API key and no cloud service: a mocked model plays the agent, and everything runs on your machine.

```bash
git clone https://github.com/SophusRosendahl/substation.git && cd substation
npm install
npm run dev:documents
```

The terminal ends with the address to open and what to try there. Or with nothing to install: [![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?quickstart=1)

![A contract in a document editor. The agent's edit to the liability clause sits in the text as a tracked change, struck through in red and inserted in green. Beside it, a card with the suggested change and Accept and Reject, and the comment that tagged the agent with its reply.](docs/assets/documents.png)

| App | Start | Try this |
| --- | --- | --- |
| [**Documents**](examples/documents) | `npm run dev:documents` | Select "two (2) times" in §7 and comment `@agent align this with our liability cap in the playbook`. The agent's edits arrive as tracked changes |
| [**Shifts**](examples/shifts) | `npm run dev:shifts` | Write `Maria is out Thursday, cover her shift` in the chat. One rule applies, proposes or refuses each change |
| [**Tickets**](examples/tickets) | `npm run dev:tickets` | Open a ticket and comment `@agent take this one` |
| [**Quotes**](examples/quotes) | `npm run dev:quotes` | Click "Use the example email" and start the quote. The agent works in steps, and a person signs off each one |

## Tutorials

When you want to build your own, the tutorials go from an empty folder to an agent in an app you already have:

| | Tutorial | What you learn |
| --- | --- | --- |
| 1 | [**Build an agentic app**](demos/build-an-agentic-app.ipynb), a notebook | A ticket tracker from an empty folder, cell by cell: a plain React app, then the tools, what wakes the agent, and `new AgentOS()` |
| 2 | [Let it act, within limits](docs/tutorials/02-within-limits.md) | Policies: what the agent does alone, and what waits for a person |
| 3 | [When it needs to ask](docs/tutorials/03-ask-first.md) | Questions: the agent asks, and the answer continues the work |
| 4 | [Bring it to your own app](docs/tutorials/04-your-own-app.md) | The same steps in an app you already have |

The reference for everything is [the guide](docs/guide.md). Building with a coding agent? Point it at [`packages/engine/AGENTS.md`](packages/engine/AGENTS.md).

## License

[Apache License 2.0](LICENSE). Contributions are accepted under the same license.
