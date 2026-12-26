# Examples

Complete apps built on Substation. Each runs on its own with `npm run dev -w <name>` from the repo root, with no API key: a mocked model plays the agent.

| App | What it shows | Run |
| --- | --- | --- |
| [`shifts`](shifts) | A café's shift schedule that a manager and an agent keep together: a chat, notes that tag the agent, and one policy that applies, proposes or refuses each change | `npm run dev:shifts` |
| [`tickets`](tickets) | The smallest complete app, and the one to copy when you start your own: tag the agent on a ticket and it does the work | `npm run dev:tickets` |
| [`documents`](documents) | The flagship. A document with a comment pane: the agent's edits arrive as tracked changes, under approval rules your users set. Built on the ready-made kits | `npm run dev:documents` |
| [`quotes`](quotes) | Work in steps that people sign off: a food truck for a birthday, from the customer's email to the PDF, with a person approving each step | `npm run dev:quotes` |

Read them in that order. Every app has the same layout:

| | |
| --- | --- |
| `server/` | The app's data and the routes the page calls |
| `agent/tools.ts` | What the agent may do, each tool with a policy |
| `agent/interactions.ts` | What wakes the agent, what it reads, what it is told |
| `agent/station.ts`, `server.ts` | `new Substation({ interactions, api })` and `station.serve()` |
| `src/` | The page |
| `test/` | The agent's side on a real engine |

For a walkthrough of one idea at a time, see [`demos/`](../demos).
