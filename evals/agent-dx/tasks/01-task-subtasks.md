# Add an interaction: @agent on a new ticket proposes subtasks

In `examples/tickets`, add creating a ticket (`POST /api/tickets`, with a title and a description). The page records it as `ticket.created`; make that event carry `meta.mentionsAgent` when the title contains `@agent`. A ticket can have a parent (`parentId`).

Then add an interaction `ticket.created_mention` that, when a ticket mentioning @agent is created, gives the agent the ticket as context and lets it call a new `propose_subtasks` action (policy `propose`) that creates the subtasks when a human approves.

## Done when (score each 0/1)
- [ ] `npm run check` passes and lists `ticket.created_mention` with `propose_subtasks` (propose)
- [ ] `agent/os.ts` is unchanged: exporting the interaction from `agent/interactions.ts` registers it
- [ ] Backend code changed only in `agent/*.ts` and `server/*.ts`; people and the agent create tickets through the same function
- [ ] The interaction references action and resolver objects, not strings
- [ ] `propose_subtasks` targets `ticket:<id>` and its execute creates tickets only on approval
- [ ] A test in `examples/tickets/test` records a ticket, claims the run, calls `propose_subtasks` and approves: no subtasks before approval, subtasks after
- [ ] No new way of doing an existing thing was introduced (AGENTS.md rule 1)
