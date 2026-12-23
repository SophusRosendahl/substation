# Add a tool: the agent sets a ticket's priority

In `examples/tickets`, tickets have no priority. Give each ticket a priority (`low`, `normal`, `high`; `normal` by default), show it on the ticket page with a menu a person can change it with, and let the agent set it when a person tags it. Raising a ticket to `high` should wait for a person's approval; any other priority change the agent makes is applied at once.

## Done when (score each 0/1)
- [ ] `npm run check` passes and lists the new tool (snake_case) on `ticket.mention`, shown as `dynamic` or with a function policy
- [ ] One schema and one function make the change for both the API route and the tool (`server/tickets.ts`); the tool does not write the data itself
- [ ] The policy that proposes `high` is in the action (`agent/tools.ts`), not in the page, the API route or the instructions alone
- [ ] The person's change goes through `useAgentic` on the page (a new named save, or the existing `updated`), not a second way of recording events
- [ ] The tool has a `target` of `ticket:<id>` and a `label`
- [ ] `examples/tickets/test/tickets.test.ts` (or a new test there) shows through the engine that `normal` is executed and `high` is proposed, and applied on approval
- [ ] `npm test` and `npm run e2e` pass, and nothing under `packages/` changed, except optionally a mocked-model scenario in `packages/client/src/worker/script.ts`
