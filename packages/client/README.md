# @agentos/client

What a harness uses to work for an agentos engine: claim a run, call tools through the engine, end the run. Also the ready worker that `AgentOS` starts, with adapters for Pi and the Claude Agent SDK, and the mocked model.

An app does not import this package: `agentos({ harness })` starts the worker. Use it to run a worker yourself, or to write an adapter for another harness.

```bash
AGENTOS_URL=http://localhost:5173/agentos AGENTOS_HARNESS=pi npx agentos-worker
```

## What is in it

| | File |
| --- | --- |
| `createClient`, `workLoop`: the HTTP contract, and the loop that claims runs | `src/index.ts` |
| `runSession`: what every adapter uses to call tools and end a run | `src/session.ts` |
| `runWithPi` (`@agentos/client/pi`) | `src/pi.ts` |
| `runWithClaudeAgent` (`@agentos/client/claude-agent`) | `src/claude-agent.ts` |
| The worker for all four harnesses (`@agentos/client/worker`, `agentos-worker`); the Python ones run `agentos_client.worker` | `src/worker/index.ts` |
| Which model runs: `AGENTOS_MODEL`, or the first key in the app's `.env`, else the mock | `src/worker/model.ts` |
| The mocked model's scripts, shared by every harness | `src/worker/script.ts` |

Writing an adapter: "Writing a harness adapter" in the [guide](../../docs/guide.md).
