# Tutorials

For developers who have tried [the apps](../../README.md#try-example-apps) and want to build their own. The tutorials go from an empty folder to an agent in an app you already have. They need no API key: a mocked model plays the agent.

| | Tutorial | You type | What you learn |
| --- | --- | --- | --- |
| 1 | [**Build an agentic app**](../../demos/build-an-agentic-app.ipynb), a notebook | `@agent take this one` | A ticket tracker from an empty folder, cell by cell: a plain React app, then the tools, what wakes the agent, and `new Substation()` |
| 2 | [Let it act, within limits](02-within-limits.md) | `@agent delete feedback.md` | Policies: what the agent does alone, and what waits for a person |
| 3 | [When it needs to ask](03-ask-first.md) | `@agent take this, and ask me which tone first` | Questions: the agent asks, and the answer continues the work |
| 4 | [Bring it to your own app](04-your-own-app.md) | | The same steps in an app you already have, or in a new one |

Tutorial 1 runs in Jupyter ([how](../../demos/README.md)), or in a GitHub Codespace with nothing to install. Prefer reading to running? [Give the agent a ticket](01-tag-the-agent.md) walks through the finished ticket board, with the agent's own folder of files.

Tutorials 1 to 3 use the ticket board, and 2 and 3 have you add a few lines to it, in [`examples/tickets`](../../examples/tickets) (`npm run dev:tickets`).

## A longer read

[A shift schedule you run with an agent](shifts.md) explains how the shifts app is built: a chat, notes on a shift, and one policy that applies, proposes or refuses each change.

`npm run e2e` (the tests in `tests/`) plays every app on each change to the repo, so what you read here is what the code does.
