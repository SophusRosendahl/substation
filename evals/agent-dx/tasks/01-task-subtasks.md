# Add an interaction: @agent on a task proposes subtasks

In `examples/contract-review`, add tasks to the app: a `tasks` table in `agent/db.ts` (id, docId, title, parentId nullable) and a `POST /api/tasks` route in `server/api.ts` that records `task.created`, with `meta.mentionsAgent` set when the title contains `@agent`.

Then add an interaction `task.mention` that, when a task mentioning @agent is created, gives the agent the task and its document as context and lets it call a new `propose_subtasks` action (policy `propose`) that creates the subtasks when a human approves.

## Done when (score each 0/1)
- [ ] `npm run check` passes and lists `task.mention` with `propose_subtasks` (propose)
- [ ] `agent/engine.ts` is unchanged: exporting the interaction from `agent/interactions.ts` registers it
- [ ] Backend code changed only in `agent/*.ts` and `server/api.ts`; the route's event also has `meta.target` (e.g. `doc:<docId>`)
- [ ] The interaction references action and resolver objects, not strings
- [ ] `propose_subtasks` targets `task:<id>` and its execute inserts rows only on approval
- [ ] A test in `examples/contract-review/test` records a task, claims the run, calls `propose_subtasks` and approves: no rows before approval, rows after
- [ ] No new way of doing an existing thing was introduced (AGENTS.md rule 1)
