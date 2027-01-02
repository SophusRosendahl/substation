# @substation-ai/client

What a harness uses to work for a Substation engine: claim a run, call tools through the engine, end the run. Also the ready worker that `Substation` starts, with adapters for Pi and the Claude Agent SDK, and the scripted agent.

An app does not import this package: `new Substation({ harness })` starts the worker. Use it to run a worker yourself, or to write an adapter for another harness.

```bash
SUBSTATION_URL=http://localhost:5173/substation SUBSTATION_HARNESS=pi npx substation-worker
```

Hermes and the NeMo Agent Toolkit are Python. Install [uv](https://docs.astral.sh/uv/) once; on the first start it fetches a suitable Python and the harness, so having Python yourself is not needed. The Claude Agent SDK is an extra package: `npm install @anthropic-ai/claude-agent-sdk`.

## What is in it

| | File |
| --- | --- |
| `createClient`, `workLoop`: the HTTP contract, and the loop that claims runs | `src/index.ts` |
| `runSession`: what every adapter uses to call tools and end a run | `src/session.ts` |
| `runWithPi` (`@substation-ai/client/pi`) | `src/pi.ts` |
| `runWithClaudeAgent` (`@substation-ai/client/claude-agent`) | `src/claude-agent.ts` |
| The worker for all four harnesses (`@substation-ai/client/worker`, `substation-worker`); the Python ones run `substation_client.worker` | `src/worker/index.ts` |
| Which model runs: `SUBSTATION_MODEL`, or the first key in the app's `.env`, else the scripted agent | `src/worker/model.ts` |
| The scripted agent's scripts, shared by every harness | `src/worker/script.ts` |

Writing an adapter, the run lifecycle and the HTTP routes: [`docs/harnesses.md`](../../docs/harnesses.md).
