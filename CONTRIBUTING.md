# Contributing

Thanks for helping. For a bug or an idea, open an issue. For a larger change, open one first, so we can agree on it before you write the code.

## Set up

Needs Node 22.13 or newer. The Python harnesses and the tutorials also need [uv](https://docs.astral.sh/uv/).

```bash
npm install                 # also builds packages/*
npm run dev:tickets         # an example app on http://localhost:5173
```

## Before you open a pull request

```bash
npm run check               # types, and substation check on the example apps
npm test                    # unit tests
npm run e2e                 # the example apps from start to end, with the scripted agent
```

Update the docs in the same change, and add a line to [CHANGELOG.md](CHANGELOG.md) if app developers will notice it. GitHub runs all of these again, on every harness.

## What to read

- [`AGENTS.md`](AGENTS.md): a map of the repo and the rules in short, for people and coding agents.
- [`docs/design.md`](docs/design.md): the decisions behind Substation. They are binding.
- [`docs/rules.md`](docs/rules.md): the rules in full, with the reasons.
- [`docs/harnesses.md`](docs/harnesses.md): how a harness connects, and how to add one.

## All commands

| Command | What it does |
| --- | --- |
| `npm run dev:documents` | The document review app. Also `dev:tickets` and `dev:quotes` |
| `npm run build` | Rebuilds `packages/*`. Run it (or `check`) after changing a package, so the examples pick it up |
| `npm run check` | Types, then `substation check` on the example apps. A new app under `examples/` must be added to this script |
| `npm test` | Unit tests of the packages and the examples |
| `npm run e2e` | The example apps end to end, with no network |
| `npm run test:new-app` | Follows [your-own-app.md](docs/your-own-app.md) in a new app outside the repo, and uses its page in Chrome. Needs the network |
| `npm run tutorials` | The notebooks in JupyterLab. Needs Deno (`deno jupyter --install`) and uv |
| `npm run build -w tickets && npm start -w tickets` | An example as it runs in production |
| `cd packages/client-py && uv run --extra hermes python -m unittest discover -s tests` | The Python client and the Hermes adapter. `--extra nat` for the NeMo Agent Toolkit |

## End-to-end tests

`npm run e2e` runs each example's `test/e2e.ts`. Each starts its example the way `npm run dev` does, on its own data and a free port, so it runs next to `npm run dev`. They play tickets (take a ticket; close one, which waits for approval; give one away, which is refused; a comment without `@agent` starts nothing), documents (a comment without `@agent`, ask first, the two edits, reads, a follow-up while the agent works, acting on another comment) and quotes (a birthday from email to PDF, with a menu item refused for an allergy; a request that says almost nothing).

- One example: `node --import tsx --test examples/tickets/test/e2e.ts`.
- Another harness: `SUBSTATION_HARNESS=claude-agent npm run e2e`, or `hermes`, or `nat`. CI runs all four.
- The tests use `startApp` from `@substation-ai/engine/testing`, which an app of your own can use the same way.
