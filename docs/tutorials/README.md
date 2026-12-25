# Tutorials

Walkthroughs for developers: what you can build with Substation, and how little it takes. They run with no API key: a mocked model plays the agent.

```bash
git clone https://github.com/SophusRosendahl/substation.git && cd substation
npm install
npm run dev        # http://localhost:5173
```

## Start here

[**A shift schedule you run with an agent**](shifts.md) (`npm run dev`, fifteen minutes). A manager and an agent keep a café's week together: a chat, notes on a shift, and one policy that applies, proposes or refuses each change. The agent's work is blocks moving on a grid.

## The parts, one at a time

Four short ones on the smallest app, a ticket tracker (`npm run dev:tickets`). Tutorial 1 reads it; tutorials 2 and 3 have you add to it, a few lines each:

| | Tutorial | You type | What you learn |
| --- | --- | --- | --- |
| 1 | [Tag the agent on a ticket](01-tag-the-agent.md) | `@agent take this one` | The three places an app meets the agent: the page, the tools, the interaction |
| 2 | [Let it act, within limits](02-within-limits.md) | `@agent close this` | Policies: what the agent does alone, and what waits for a person |
| 3 | [When it needs to ask](03-ask-first.md) | `@agent take this one, and ask me who should review it` | Questions: the agent asks, and the answer continues the work |
| 4 | [Bring it to your own app](04-your-own-app.md) | | The same four changes in an app you already have, or in a new one |

`npm run e2e` (the tests in `tests/`) plays the shifts tutorial and the first ticket tutorial on every change to the repo, so what you read there is what the code does.

## More to build

The same parts, in larger apps:

- **A document editor where the agent's edits are tracked changes.** `npm run dev:documents`: comment `@agent align this with our liability cap` on a contract clause. The agent proposes edits, and the people using the app set the rules for which ones need approval. ([`examples/documents`](../../examples/documents))
- **Work in steps that people sign off.** `npm run dev:quotes`: the agent fills in a quote, a person approves each step, and the agent makes the PDF. ([`examples/quotes`](../../examples/quotes))
- **The first tutorial as a notebook**, building the ticket tracker from an empty folder, cell by cell. `npm run demo` (needs Deno and uv). ([`demos/build-an-agentic-app.ipynb`](../../demos/build-an-agentic-app.ipynb))
