# Agent-DX eval

Measures how well a coding agent can extend an agentos app by following `AGENTS.md`. Each task in `tasks/` is a prompt plus a "Done when" checklist.

```bash
npm run eval            # every task; needs the `claude` CLI, or set AGENT_CMD
npm run eval -- 01      # one task
```

For each task the script copies the repo to a temp dir, installs, runs the agent, then runs `npm run check`, `npm test` and `npm run e2e`. Results land in `results/*.json` with `score: null`: open the work dir, tick the checklist and fill in `score` and `notes` by hand.
