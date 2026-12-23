# Baseline

Scored runs of the agent-DX eval, newest first. Add a row when the docs an agent reads change (`AGENTS.md`, `docs/`, the package READMEs), so the effect can be seen.

| Date | Docs at | Task | Hint | Agent | Time | check / test / e2e | Score | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-23 | The short `AGENTS.md` with `docs/rules.md`, package READMEs and `docs/tutorials` | 04 ticket priority | no | `claude -p` (default model) | 4 min 31 s | pass / pass / pass | 7/7 | One schema and one function for the route and the tool; the policy in the action; the person's change as a new `useAgentic` save; `<Proposals direct={false}>` for the card; a test through the engine. It also added a mocked-model scenario and an e2e case, as `AGENTS.md` asks, and updated the tickets README and story 1. |

Not yet run against these docs: tasks 01, 02, 03 and 05, and task 04 with the hint. `npm run eval -- 05` is the one to run next: it shows whether an agent can build a new app from the docs alone.
