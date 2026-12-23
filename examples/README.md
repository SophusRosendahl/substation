# Examples

Complete apps built on Substation. Each runs on its own with `npm run dev -w <name>` from the repo root, with no API key: a mocked model plays the agent.

| App | What it shows | Run |
| --- | --- | --- |
| [`shifts`](shifts) | The flagship. A café's shift schedule that a manager and an agent keep together: a chat, notes that tag the agent, and one policy that applies, proposes or refuses each change | `npm run dev` |
| [`tickets`](tickets) | The smallest complete app, and the one to copy when you start your own: tag the agent on a ticket and it does the work | `npm run dev:tickets` |
| [`contract-review`](contract-review) | A document with a comment pane: the agent's edits arrive as tracked changes, under approval rules your users set. Built on the ready-made kits | `npm run dev:contract` |
| [`quotes`](quotes) | Work in steps that people sign off: the agent fills in a quote, a person approves each step, the agent makes the PDF | `npm run dev:quotes` |

Read them in that order. Every app has the same layout:

| | |
| --- | --- |
| `server/` | The app's data and the routes the page calls |
| `agent/tools.ts` | What the agent may do, each tool with a policy |
| `agent/interactions.ts` | What wakes the agent, what it reads, what it is told |
| `agent/os.ts`, `server.ts` | `new AgentOS({ interactions, api })` and `os.serve()` |
| `src/` | The page |
| `test/` | The agent's side on a real engine |

For a walkthrough of one idea at a time, see [`demos/`](../demos).
