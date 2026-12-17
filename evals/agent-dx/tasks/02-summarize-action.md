# Add an auto action: summarize a document into the thread

In `examples/contract-review`, add an action `post_summary` (policy `auto`) that takes `{ threadId, docId, summary }` and posts the summary as a comment in the thread. Make it available to the existing `comment.mention` interaction and tell the agent in its instructions (the kit's default plus your line) when to use it ("@agent summarize this").

## Done when (score each 0/1)
- [ ] `npm run check` passes and shows `post_summary` with policy `auto`
- [ ] The action is defined once in `agent/actions.ts` and listed in `comment.mention`
- [ ] It targets `thread:<threadId>` so the UI updates the thread live
- [ ] `npm run e2e` still passes
- [ ] Errors it can throw state the fix
