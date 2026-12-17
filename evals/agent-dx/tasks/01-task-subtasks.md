# Add an interaction: @agent on a task proposes subtasks

In `examples/contract-review`, creating a task (`POST /api/tasks`) records `task.created`. Make it carry `meta.mentionsAgent` when the title contains `@agent`.

Then add an interaction `task.created_mention` that, when a task mentioning @agent is created, gives the agent the task and its document as context and lets it call a new `propose_subtasks` action (policy `propose`) that creates the subtasks when a human approves.

## Done when (score each 0/1)
- [ ] `npm run check` passes and lists `task.created_mention` with `propose_subtasks` (propose)
- [ ] `agent/engine.ts` is unchanged: exporting the interaction from `agent/interactions.ts` registers it
- [ ] Backend code changed only in `agent/*.ts`, `server/api.ts` or the kit whose door records the event; the event keeps `meta.target`
- [ ] The interaction references action and resolver objects, not strings
- [ ] `propose_subtasks` targets `task:<id>` and its execute inserts rows only on approval
- [ ] A test (`examples/contract-review/test`, added to the `test` script) records a task, claims the run, calls `propose_subtasks` and approves: no rows before approval, rows after
- [ ] No new way of doing an existing thing was introduced (AGENTS.md rule 1)
