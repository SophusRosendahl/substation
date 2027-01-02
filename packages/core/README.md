# @substation-ai/core

> **Building an app?** You do not install this package: `@substation-ai/engine` re-exports what an app needs from it, and its `AGENTS.md` (`npx substation guide`) says how. This package is the contract underneath, for the other packages and for people writing a harness.

The contract every other package shares, and the three helpers an app defines its agent with.

An example of each helper: [the guide for coding agents](../../packages/engine/AGENTS.md#the-one-path).

## What is in it

| | File |
| --- | --- |
| `defineInteraction`, `defineTool`, `defineResolver` | `src/define.ts` |
| The types: events, runs, proposals, approval requests, artifact refs (`parseArtifact`) | `src/contract.ts` |
| Tool specs and the result text the model reads (`describeResult`), `formatZodError` | `src/tools.ts` |
| The prompt every harness gets (`compilePrompt`) | `src/prompt.ts` |
| What `npm run check` validates (`validateRegistry`) | `src/registry.ts` |
| `mentionsAgent(text)`: the one rule for what counts as tagging the agent | `src/mention.ts` |

The rules these helpers follow: [`AGENTS.md`](../../AGENTS.md). To see them at work: the [tutorials](../../tutorials/README.md).
