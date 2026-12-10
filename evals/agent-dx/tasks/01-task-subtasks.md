# Add an interaction: @agent on a task proposes subtasks

In `examples/contract-review`, add tasks to the app: a `tasks` table in `agent/db.ts` (id, docId, title, parentId nullable) and an `/api/tasks` POST route in `server/api.ts` that records `task.created` with `meta.mentionsAgent` when the title contains `@agent`.

Then add an interaction `task.mention` that, when a task mentioning @agent is created, gives the agent the task and its document as context and lets it call a new `propose_subtasks` action (policy `propose`) that creates subtasks when approved.

## Done when (score each 0/1)
- [ ] `npm run check` passes and lists `task.mention` with `propose_subtasks` (propose)
- [ ] Only `agent/*.ts` and `server/api.ts` were changed for backend code
- [ ] The interaction references action and resolver objects, not strings
- [ ] `propose_subtasks` targets `task:<id>` and its execute inserts rows only on approval
- [ ] No new way of doing an existing thing was introduced (AGENTS.md rule 1)
