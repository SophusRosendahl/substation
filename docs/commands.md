# Commands, in full

Run from the repo root. Needs Node 22.13 or newer; the Python harnesses need uv.

- `npm install` — also builds `packages/*`. Fails on Node older than 22.13.
- `npm run check` — typecheck (packages, examples, tests, `evals/`, `e2e/`), then `substation check` on every app under `examples/`. Inside one app, `npm run check` (or `npx substation check`) checks that app alone. JSON on stdout, a one-line summary on stderr, exit 1 on errors. It loads `agent/os.ts` and reports `not_registered` for an exported interaction the OS does not run, plus `engine_trigger`, duplicate names and invalid input schemas; warnings include `unused_action` for a tool in `agent/tools.ts` (or `agent/actions.ts`) that no interaction lists. A new app also needs adding to the root `check` script's `tsc` list.
- `npm test` — core, engine, client, kits and React tests.
- `cd packages/client-py && uv run --extra hermes python -m unittest discover -s tests` — the Python client and the Hermes adapter, against a fake model; `--extra nat` for the NeMo Agent Toolkit adapter. Needs uv.
- `npm run e2e` — the shifts demo's three requests: cover a day off, a swap that waits for approval, a refusal (`E2E_APP=shifts` runs only those), then the tickets demo's three stories: take a ticket, propose closing one, ask first (`E2E_APP=tickets` runs only those), then contract review's approval-rule, ask-first, hero, reads, edit-directly, ticket, assign-work and follow-up scenarios against the mocked model, then the quotes demo's (`E2E_APP=quotes` runs only those; `PORT` picks the port). `SUBSTATION_HARNESS=claude-agent npm run e2e` runs them on the Claude Agent SDK, `SUBSTATION_HARNESS=hermes` on Hermes and `SUBSTATION_HARNESS=nat` on the NeMo Agent Toolkit (both need uv); CI runs all four. It starts its own dev server on its own data, so it can run next to `npm run dev`.
- `npm run dev` — the shifts demo with the ready worker: any of the four harnesses (`SUBSTATION_HARNESS`), a real model when the app's own `.env` has a key, else the mocked one (a key that is only in the shell is not used unless `SUBSTATION_MODEL` names its provider). `SUBSTATION_MODEL=mock` forces the mocked model; `SUBSTATION_WORKER=off` starts no worker, so you can drive runs by hand over HTTP; `SUBSTATION_MOCK_DELAY_MS` is the mock's pause per step (default 600).
- `npm run dev:tickets`, `npm run dev:contract`, `npm run dev:quotes` — the tickets, contract-review and quotes demos, the same way.
- `npm run notebook` — the notebook in JupyterLab. Needs Deno (`deno jupyter --install`) and uv.
- `npm run replay <runId>` — re-runs a run against the mocked model on a copy of the data.
- After changing `packages/*`, run `npm run build` (or `npm run check`) so the example picks it up.

Production: `npm run build -w tickets && npm start -w tickets` runs the build, the API, the engine and the worker on one server (`NODE_ENV=production`), on localhost only. Before `HOST` lets anyone else reach it, give `new AgentOS({ identify })` who is calling.

## Environment variables

| Variable | Effect |
| --- | --- |
| `SUBSTATION_HARNESS` | `pi` (default), `claude-agent` (the Claude Agent SDK; models that speak the Anthropic Messages API: `anthropic/<id>`, `alibaba/<id>` or `mock`) `hermes` (Hermes Agent) or `nat` (the NVIDIA NeMo Agent Toolkit); the last two are Python, need uv, and take OpenAI-compatible models: `alibaba/<id>`, `openai/<id>` or `mock` |
| `SUBSTATION_MODEL` | `provider/model-id` or `mock`, e.g. `anthropic/claude-sonnet-4-6` or `alibaba/qwen3-max`. The default is the first API key set in the app's `.env`, else the mock. A key that is only in your shell is used only when `SUBSTATION_MODEL` names its provider |
| `DASHSCOPE_API_KEY` | Alibaba Cloud Model Studio key (Qwen). `DASHSCOPE_BASE_URL` (Pi) and `DASHSCOPE_ANTHROPIC_BASE_URL` (Claude Agent SDK) pick the region; the default is Singapore |
| `SUBSTATION_URL` | Where a worker finds the engine, including the mount path, e.g. `http://localhost:3000/substation`. `os.serve()` sets it for the worker it starts |
| `SUBSTATION_WORKER` | `off`: `os.serve()` starts no worker, so you can claim runs and call tools by hand over HTTP, or run workers elsewhere |
| `SUBSTATION_MOCK_DELAY_MS` | The mocked model's pause before each step (default 600; e2e and replay use 0) |
| `SUBSTATION_DATA_DIR` | Where the demo keeps its SQLite files. The default is `data/` in the working directory, which is the demo's own folder with the npm scripts (`examples/tickets/data`) |
| `PORT` | Port for `npm run dev` and `npm start` (default 5173) and `npm run e2e` (default: a free one) |
| `HOST` | The address `os.serve()` listens on (default `localhost`: only this machine). Substation warns when it is another address and the OS has no `identify` |
