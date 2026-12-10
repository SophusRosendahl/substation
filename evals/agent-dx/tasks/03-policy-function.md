# Use a policy function: auto-apply trivial edits

Change `propose_edit` in `examples/contract-review/agent/actions.ts` so that edits which only change whitespace or punctuation are applied immediately (`auto`), and every other edit is proposed (`propose`).

## Done when (score each 0/1)
- [ ] The policy is a function of the input, in the action definition (not in the harness or the UI)
- [ ] `npm run check` passes
- [ ] `npm run e2e` still passes (the hero edits are substantive, so still proposed)
- [ ] An engine test or a short script shows a whitespace-only edit is executed, not proposed
- [ ] No change to `packages/` was needed
