# Commands and settings

The `substation` command comes with `@substation-ai/engine`. Run it in your app's folder.

| Command | What it does |
| --- | --- |
| `npx substation setup` | Asks who plays the agent: the scripted agent, or a real model and its key. Saves it in `.env` |
| `npx substation check` | Is the agent wired correctly, and do the evals still fit the app? |
| `npx substation intent` | Writes or refreshes `agent/intent.yaml`, for you to add cases |
| `npx substation eval` | Plays those cases and says which went right |
| `npx substation guide` | Prints the guide for coding agents |

It is handy to have them as scripts in your `package.json`:

```json
"dev": "substation setup && tsx watch server.ts",
"check": "substation check",
"intent": "substation intent",
"eval": "substation eval"
```

Working on Substation itself? Those commands are in [CONTRIBUTING.md](../CONTRIBUTING.md).

## `substation setup`

It asks who plays the agent, once:

- **The scripted agent** needs no key. It plays the cases in your `agent/intent.yaml`; in the example apps it also knows each app's suggested requests.
- **A real model.** It asks for the provider, the harness and the key (typed hidden), and saves them in the app's `.env`. Keep that file out of git.

A real model is tried with one tiny request each time, before the app opens, so you see at once if the key is wrong. To choose again, remove the lines from `.env`. With no terminal to ask in, as in CI, it asks nothing.

A key that is only in your shell is not used, unless `SUBSTATION_MODEL` names its provider.

## `substation intent` and `substation eval`

| Command | What it does |
| --- | --- |
| `npx substation intent [app]` | Writes or refreshes `agent/intent.yaml`: every input type the app's interactions wake on, with the tools allowed for it and their arguments. Your cases are never changed |
| `npx substation eval [app]` | Plays every `try` row of the file's cases on the model the app uses, and reports what the agent did. Exits 1 when a row fails |
| `npx substation eval [app] --mock` | The same with the scripted agent: checks the wiring, spends nothing |

The file and its fields: [Intent](guide.md#intent-what-the-agent-should-do-by-example) in the guide.

## `substation check`

Is an app's agent wired correctly? Each error says how to fix it.

- It loads the app's `agent/station.ts`, `agent/interactions.ts` and `agent/tools.ts`, and reads the source of the page and the server for the changes they record.
- It keeps the evals true to the app: a tool, argument or trigger that changed, or a change renamed in a component (`change_renamed`) or removed (`change_not_recorded`, a warning), is reported with the cases in `agent/intent.yaml` that no longer fit.
- It prints JSON on stdout (every interaction with its trigger, context and tools with their policies), a one-line summary on stderr, and exits 1 on an error.
- Errors: `not_registered` (an exported interaction Substation does not run), `engine_trigger`, duplicate names, invalid input schemas. Warnings: `unused_tool` (a tool no interaction lists), `no_interactions`.

## Environment variables

| Variable | Effect |
| --- | --- |
| `SUBSTATION_HARNESS` | `pi` (default), `claude-agent`, `hermes` or `nat`. The Claude Agent SDK takes models that speak the Anthropic Messages API (`anthropic/<id>`, `alibaba/<id>`, `fireworks/<id>`), and needs `@anthropic-ai/claude-agent-sdk` installed. Hermes and the NeMo Agent Toolkit are Python, need uv, and take OpenAI-compatible models (`openai/<id>`, `alibaba/<id>`, `fireworks/<id>`). All take `mock` |
| `SUBSTATION_MODEL` | `provider/model-id` or `mock`, e.g. `anthropic/claude-sonnet-4-6`. The default is the first API key set in the app's `.env`, else the scripted agent |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DASHSCOPE_API_KEY`, `FIREWORKS_API_KEY` | One model key, in the app's `.env`. `DASHSCOPE_BASE_URL` (Pi) and `DASHSCOPE_ANTHROPIC_BASE_URL` (Claude Agent SDK) pick Alibaba's region; the default is Singapore |
| `SUBSTATION_WORKER` | `off`: `station.serve()` starts no worker, so you can claim runs and call tools by hand over HTTP, or run workers elsewhere with `substation-worker` |
| `SUBSTATION_URL` | Where a worker finds the engine, including the mount path: `http://localhost:3000/substation`. `station.serve()` sets it for the worker it starts |
| `SUBSTATION_TOKEN` | The worker's secret, for a Substation with `identify`. `station.serve()` makes one for the worker it starts; set it on both sides for a worker you start elsewhere |
| `SUBSTATION_PYTHON_PROJECT` | The uv project the Python harnesses run from (default: `packages/client-py`; from npm, the copy inside `@substation-ai/client`) |
| `SUBSTATION_MOCK_DELAY_MS` | The scripted agent's pause before each step (default 600; the end-to-end tests use 200) |
| `SUBSTATION_DATA_DIR` | Where an app keeps its SQLite files. The default is `data/` in the app's folder |
| `PORT` | The port for `npm run dev` and `npm start` (default 5173) |
| `HOST` | The address `station.serve()` listens on (default `localhost`: this machine only). Substation warns when it is another address and Substation has no `identify` |
