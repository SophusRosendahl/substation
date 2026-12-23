# Agent-DX eval

Measures how well a coding agent can extend a Substation app from what the repo teaches it (`AGENTS.md`, loaded by Claude Code through `CLAUDE.md`). Each task in `tasks/` is a prompt plus a "Done when" checklist for the scorer.

Tasks 01 to 03 extend the contract-review demo; 04 adds a tool to the tickets demo; 05 builds a new app from nothing. The docs an agent reads (`AGENTS.md`, `docs/`, the package READMEs) must not contain a task's answer: their examples use other names on purpose. Scored runs are recorded in [`BASELINE.md`](BASELINE.md), so a change to the docs can be compared with what came before.

```bash
npm run eval                   # every task; needs the `claude` CLI, or set AGENT_CMD
npm run eval -- 01             # tasks whose file name contains "01"
npm run eval -- 01 --no-hint   # without "Read AGENTS.md first": does the agent find the rules itself?
```

For each task the script:

1. copies the repo to a temp dir, without `evals/` (the agent never sees a checklist), build output, data or `.env`;
2. installs, then commits and tags the copy `base`;
3. runs the agent on the task text above "Done when" (the prompt file is kept in `results/`). The default is `claude -p` with edits accepted and only the guards and read-only shell commands allowed; it is stopped after 30 minutes (`EVAL_AGENT_TIMEOUT_MS`);
4. runs `npm run check`, `npm test` and `npm run e2e`, and records `git diff --stat base`.

Results land in `results/*.json` with `score: null`: open the work dir (`git diff base`), tick the checklist and fill in `score` and `notes` by hand. Run with and without `--no-hint` to see how much the pointer matters.
