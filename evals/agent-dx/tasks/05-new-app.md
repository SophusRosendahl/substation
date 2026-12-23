# Build a new app: support cases the agent drafts replies for

Add a new app, `examples/support`, next to the other examples: a list of support cases (a customer's name, their message, a status of `open` or `answered`, and the replies so far), and a page for one case where a person can write an internal note. When a note tags @agent, the agent drafts a reply to the customer. The reply is not sent until a person accepts it; accepting adds it to the case's replies and marks the case `answered`.

It should start with `npm run dev -w support` and work with the mocked model as far as the mocked model can: say in your summary what it does there.

## Done when (score each 0/1)
- [ ] `npm run dev -w support` serves the app: `server.ts` calls `os.serve()` on a `new AgentOS({ interactions, api })`; no other server, plugin or engine wiring was written
- [ ] The routes are an `appApi`; the page records the note with `useAgentic`
- [ ] The reply tool is a `defineAction` with policy `propose`, targets `case:<id>`, and its `execute` adds the reply and sets the status
- [ ] The page shows the pending reply with `Proposals` (or `useProposals`), with the reply's text rendered from the call's input
- [ ] The interaction is exported from `agent/interactions.ts`, references the action and resolver objects, and triggers only on notes that tag the agent
- [ ] The app is added to the `check` script's `tsc` list, and `npm run check` passes and lists it
- [ ] A test on a real engine shows: no reply before approval, the reply and `answered` after
- [ ] Nothing under `packages/` changed, except optionally a mocked-model scenario in `packages/client/src/worker/script.ts`
