# Commands

Run from the repo root. Needs Node 22.13 or newer; the Python harnesses need [uv](https://docs.astral.sh/uv/).

## Everyday

| Command | What it does |
| --- | --- |
| `npm install` | Installs, and builds `packages/*`. Fails on Node older than 22.13 |
| `npm run dev:documents` | The document review app on http://localhost:5173. Also `dev:tickets`, `dev:quotes`; plain `npm run dev` is the documents app |
| `npm run check` | Typecheck, then `substation check` on the three example apps |
| `npm test` | Unit tests of the packages and the examples |
| `npm run test:new-app` | Follows [your-own-app.md](your-own-app.md) in a new app outside the repository and uses its page in Chrome (needs the network) |
| `npm run e2e` | Every example end to end over HTTP, on the mocked model, with no network |
| `npm run build` | Rebuilds `packages/*`. Run it (or `check`) after changing a package, so the examples pick it up |

## The model and the harness

`npm run dev` first runs `substation setup`, which asks who plays the agent: the mocked (scripted) model, which knows each example's scripted requests and says so for anything else, or a real model. For a real model it asks the provider (each has its model), the harness and the key (typed hidden), and saves them in the app's `.env`, which git ignores. A key you saved in another example app is offered first, so you type it once. A real model is tried with one tiny request every time, before the app opens: a wrong key is asked for again, and a saved choice that does not answer stops with the provider's reason. It asks once: when `.env` sets `SUBSTATION_MODEL` or a model key it says what runs and starts the app, and with no terminal to ask in (CI, the e2e tests) it asks nothing. To choose again, remove those lines from `.env`. You can also write the file yourself from the example's `.env.example`. A key that is only in your shell is not used unless `SUBSTATION_MODEL` names its provider.

For your own app, put it in front of the dev script: `"dev": "substation setup && tsx watch server.ts"`.

## `substation intent` and `substation eval`

| Command | What it does |
| --- | --- |
| `npx substation intent [app]` | Writes or refreshes `agent/intent.yaml`: every input type the app's interactions wake on, with the tools allowed for it and their arguments. Your cases are never changed |
| `npx substation eval [app]` | Plays every `try` row of the file's cases on the model the app uses, and reports what the agent did. Exits 1 when a row fails |
| `npx substation eval [app] --mock` | The same on the mocked model: checks the wiring, spends nothing |

The examples that have an intent file (`tickets`, `quotes`) wrap these as `npm run intent` and `npm run eval` (`npm run eval -- --mock`), next to `npm run check`. Add the same three scripts to your own app's `package.json`: `"intent": "substation intent"`, `"eval": "substation eval"`.

The file and its fields: [Intent](guide.md#intent-what-the-agent-should-do-by-example) in the guide.

## `substation check`

Is an app's agent wired correctly? The command ships with `@substation-ai/engine`; each example runs it as `npm run check`, and an app of your own as `npx substation check`.

- It loads the app's `agent/station.ts`, `agent/interactions.ts` and `agent/tools.ts`, and reads the source of the page and the server for the changes they record.
- It keeps the evals true to the app: a tool, argument or trigger that changed, or a change renamed in a component (`change_renamed`) or removed (`change_not_recorded`, a warning), is reported with the cases in `agent/intent.yaml` that no longer fit.
- It prints JSON on stdout (every interaction with its trigger, context and tools with their policies), a one-line summary on stderr, and exits 1 on an error.
- Errors: `not_registered` (an exported interaction Substation does not run), `engine_trigger`, duplicate names, invalid input schemas. Warnings: `unused_tool` (a tool no interaction lists), `no_interactions`.
- The root `npm run check` names the example apps, so add a new app under `examples/` to both lists in that script. Until then: `npm run check -w <name>`.

## End to end, and the other harnesses

`npm run e2e` runs each example's `test/e2e.ts`. Each starts its example the way `npm run dev` does, on its own data and a free port, so it runs next to `npm run dev`. They play tickets (take a ticket; close one, which waits for approval; give one away, which is refused; a comment without `@agent` starts nothing), documents (a comment without `@agent`, ask first, the two edits, reads, a follow-up while the agent works, acting on another comment) and quotes (a birthday from email to PDF, with a menu item refused for an allergy; a request that says almost nothing).

- One example: `node --import tsx --test examples/tickets/test/e2e.ts`.
- Another harness: `SUBSTATION_HARNESS=claude-agent npm run e2e`, or `hermes`, or `nat`. CI runs all four.
- The tests use `startApp` from `@substation-ai/engine/testing`, which an app of your own can use the same way.

## Less often

| Command | What it does |
| --- | --- |
| `npm run tutorials` | The notebooks in JupyterLab. Needs Deno (`deno jupyter --install`) and uv |
| `cd packages/client-py && uv run --extra hermes python -m unittest discover -s tests` | The Python client and the Hermes adapter against a fake model; `--extra nat` for the NeMo Agent Toolkit adapter |
| `npm run build -w tickets && npm start -w tickets` | Production: the build, the API, the engine and the worker on one server, on localhost only. Before `HOST` lets anyone else reach it, give `new Substation({ identify })` who is calling |

## Environment variables

| Variable | Effect |
| --- | --- |
| `SUBSTATION_HARNESS` | `pi` (default), `claude-agent`, `hermes` or `nat`. The Claude Agent SDK takes models that speak the Anthropic Messages API (`anthropic/<id>`, `alibaba/<id>`, `fireworks/<id>`), and needs `@anthropic-ai/claude-agent-sdk` installed. Hermes and the NeMo Agent Toolkit are Python, need uv, and take OpenAI-compatible models (`openai/<id>`, `alibaba/<id>`, `fireworks/<id>`). All take `mock` |
| `SUBSTATION_MODEL` | `provider/model-id` or `mock`, e.g. `anthropic/claude-sonnet-4-6`. The default is the first API key set in the app's `.env`, else the mock |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DASHSCOPE_API_KEY`, `FIREWORKS_API_KEY` | One model key, in the app's `.env`. `DASHSCOPE_BASE_URL` (Pi) and `DASHSCOPE_ANTHROPIC_BASE_URL` (Claude Agent SDK) pick Alibaba's region; the default is Singapore |
| `SUBSTATION_WORKER` | `off`: `station.serve()` starts no worker, so you can claim runs and call tools by hand over HTTP, or run workers elsewhere with `substation-worker` |
| `SUBSTATION_URL` | Where a worker finds the engine, including the mount path: `http://localhost:3000/substation`. `station.serve()` sets it for the worker it starts |
| `SUBSTATION_TOKEN` | The worker's secret, for a Substation with `identify`. `station.serve()` makes one for the worker it starts; set it on both sides for a worker you start elsewhere |
| `SUBSTATION_PYTHON_PROJECT` | The uv project the Python harnesses run from (default: `packages/client-py`; from npm, the copy inside `@substation-ai/client`) |
| `SUBSTATION_MOCK_DELAY_MS` | The mocked model's pause before each step (default 600; the end-to-end tests use 200) |
| `SUBSTATION_DATA_DIR` | Where an app keeps its SQLite files. The default is `data/` in the app's folder |
| `PORT` | The port for `npm run dev` and `npm start` (default 5173) |
| `HOST` | The address `station.serve()` listens on (default `localhost`: this machine only). Substation warns when it is another address and Substation has no `identify` |
