# Examples

Complete apps built on Substation. Each runs on its own with `npm run dev -w <name>` from the repo root, with no API key: a scripted agent takes its place.

| App | What it shows | Run |
| --- | --- | --- |
| [`tickets`](tickets) | The smallest complete app, and the one to copy when you start your own: give the agent a ticket and it does the work. One policy applies, proposes or refuses each change | `npm run dev:tickets` |
| [`documents`](documents) | The flagship. A document with a comment pane: the agent's edits arrive as tracked changes, and a person accepts or rejects each one. Built on the ready-made kits | `npm run dev:documents` |
| [`quotes`](quotes) | Work in steps that people sign off: a food truck for a birthday, from the customer's email to the PDF, with a person approving each step | `npm run dev:quotes` |

Read them in that order. Every app has the same layout:

| | |
| --- | --- |
| `server/` | The app's data and the routes the page calls |
| `agent/tools.ts` | What the agent may do, each tool with a policy |
| `agent/interactions.ts` | What wakes the agent, what it reads, what it is told |
| `agent/intent.yaml` | What it should do, by example: also its evals (not in `documents`) |
| `agent/station.ts`, `server.ts` | `new Substation({ interactions, api, intent })` and `station.serve()` |
| `src/` | The page |
| `test/` | The agent's side on a real engine |

The look they share, one stylesheet, is in [`theme/`](theme). An app you copy out of this repo needs its own: drop the `@substation-ai/example-theme` import and dependency, or take `theme.css` along.

To learn one idea at a time, run the [tutorials](../tutorials).
