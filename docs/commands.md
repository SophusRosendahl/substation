# Commands

Run from the repo root. Needs Node 22.13 or newer; the Python harnesses need [uv](https://docs.astral.sh/uv/).

## Everyday

| Command | What it does |
| --- | --- |
| `npm install` | Installs, and builds `packages/*`. Fails on Node older than 22.13 |
| `npm run dev` | The shifts demo on http://localhost:5173 |
| `npm run dev:tickets`, `dev:documents`, `dev:quotes` | The other examples, the same way |
| `npm run check` | Typecheck, then `substation check` on every app under `examples/` |
| `npm test` | Unit tests of the packages and the examples |
| `npm run e2e` | Every example end to end over HTTP, on the mocked model, with no network |
| `npm run build` | Rebuilds `packages/*`. Run it (or `check`) after changing a package, so the examples pick it up |

## The model and the harness

`npm run dev` starts a worker with the app. Without a key the mocked model plays the agent: it knows each example's scripted requests and says so for anything else. For a real model, copy the example's `.env.example` to `.env` and set one key. A key that is only in your shell is not used unless `SUBSTATION_MODEL` names its provider.

## `substation check`

Is an app's agent wired correctly? The command ships with `@substation/engine`; each example runs it as `npm run check`, and an app of your own as `npx substation check`.

- It loads the app's `agent/os.ts`, `agent/interactions.ts` and `agent/tools.ts`.
- It prints JSON on stdout (every interaction with its trigger, context and tools with their policies), a one-line summary on stderr, and exits 1 on an error.
- Errors: `not_registered` (an exported interaction the OS does not run), `engine_trigger`, duplicate names, invalid input schemas. Warnings: `unused_action` (a tool no interaction lists), `no_interactions`.
- A new app under `examples/` also needs adding to the `tsc` list in the root `check` script.

## End to end, and the other harnesses

`npm run e2e` starts its own server on its own data and a free port, so it runs next to `npm run dev`. It plays shifts (cover a day off, a swap that waits for approval, a refusal), tickets (take a ticket; a comment without `@agent` starts nothing), documents (an approval rule, ask first, the two edits, reads, edit directly, a follow-up while the agent works) and quotes (intake, offer, PDF).

- One app: `E2E_APP=shifts node --import tsx e2e/run.ts` (`tickets`, `quotes`; the default is `documents`).
- Another harness: `SUBSTATION_HARNESS=claude-agent npm run e2e`, or `hermes`, or `nat`. CI runs all four.

## Less often

| Command | What it does |
| --- | --- |
| `npm run demo` | The notebook in JupyterLab. Needs Deno (`deno jupyter --install`) and uv |
| `npm run replay <runId>` | Re-runs a run of the documents demo against the mocked model, on a copy of the data |
| `npm run eval` | The agent-DX eval ([`evals/agent-dx`](../evals/agent-dx/README.md)). Needs the `claude` CLI |
| `cd packages/client-py && uv run --extra hermes python -m unittest discover -s tests` | The Python client and the Hermes adapter against a fake model; `--extra nat` for the NeMo Agent Toolkit adapter |
| `npm run build -w tickets && npm start -w tickets` | Production: the build, the API, the engine and the worker on one server, on localhost only. Before `HOST` lets anyone else reach it, give `new AgentOS({ identify })` who is calling |

## Environment variables

| Variable | Effect |
| --- | --- |
| `SUBSTATION_HARNESS` | `pi` (default), `claude-agent`, `hermes` or `nat`. The Claude Agent SDK takes models that speak the Anthropic Messages API (`anthropic/<id>`, `alibaba/<id>`). Hermes and the NeMo Agent Toolkit are Python, need uv, and take OpenAI-compatible models (`openai/<id>`, `alibaba/<id>`). All take `mock` |
| `SUBSTATION_MODEL` | `provider/model-id` or `mock`, e.g. `anthropic/claude-sonnet-4-6`. The default is the first API key set in the app's `.env`, else the mock |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DASHSCOPE_API_KEY` | One model key, in the app's `.env`. `DASHSCOPE_BASE_URL` (Pi) and `DASHSCOPE_ANTHROPIC_BASE_URL` (Claude Agent SDK) pick Alibaba's region; the default is Singapore |
| `SUBSTATION_WORKER` | `off`: `os.serve()` starts no worker, so you can claim runs and call tools by hand over HTTP, or run workers elsewhere with `substation-worker` |
| `SUBSTATION_URL` | Where a worker finds the engine, including the mount path: `http://localhost:3000/substation`. `os.serve()` sets it for the worker it starts |
| `SUBSTATION_TOKEN` | Sent by a worker as `Authorization: Bearer …`, for an OS with `identify` |
| `SUBSTATION_PYTHON_PROJECT` | The uv project the Python harnesses run from (default: `packages/client-py`) |
| `SUBSTATION_MOCK_DELAY_MS` | The mocked model's pause before each step (default 600; e2e and replay use 0) |
| `SUBSTATION_DATA_DIR` | Where an app keeps its SQLite files. The default is `data/` in the app's folder |
| `PORT` | The port for `npm run dev` and `npm start` (default 5173) |
| `HOST` | The address `os.serve()` listens on (default `localhost`: this machine only). Substation warns when it is another address and the OS has no `identify` |
