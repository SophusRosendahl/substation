# Use a policy function: apply trivial edits directly

In `examples/contract-review`, an edit that only changes whitespace or punctuation (a double space, a missing comma) should be applied directly instead of waiting for a human. The approval rules users set on the Rules page still come first: this changes only what happens to an edit that no rule covers, which today is a proposal. An edit that changes a number or a word ("1.5%" to "15%", "not able" to "notable") is not trivial.

## Done when (score each 0/1)
- [ ] The decision is made in `agent/actions.ts` (the `fallback` of `textDocuments`), not in the harness or the UI
- [ ] With no rule covering the text, a whitespace- or punctuation-only edit is executed and any other edit is proposed
- [ ] User rules still win: "Ask for approval" proposes a trivial edit, "Never allow" refuses it, "Apply directly" applies a substantive one
- [ ] Changes inside numbers or words are proposed ("1.5%" to "15%", "not able" to "notable")
- [ ] The agent can still get trivial fixes applied: since one verdict covers a whole call, the tool description or the instructions tell it to send them in their own `propose_edit` call
- [ ] A test (`examples/contract-review/test`, added to the `test` script) shows, through the engine (record, claim, callTool), that a whitespace-only edit is executed and a substantive one is proposed
- [ ] `npm run check`, `npm test` and `npm run e2e` pass, and nothing under `packages/` changed
