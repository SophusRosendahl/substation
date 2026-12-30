# Changelog

All `@substation-ai/*` packages share one version.

## Unreleased

**New**
- `CommentPane`: a form and the comments, for any item. Your app keeps the comments.
- Hooks and components work without `SubstationProvider`: they connect to `/substation`, and the person is "You".
- `EditProposals` also takes a tool with a single `{ find, replace }`.
- A question a harness asks with its own tool is a step of the run, so runs read the same on every harness.
- `AgentStatus` shows what the agent said when it changed nothing.
- `createHandler` takes the harness's `token`.

**Fixed**
- With `identify` set, the worker `station.serve()` starts is let in by itself. Before, it got a 401 and runs stayed queued.
- Switching the harness no longer switches the model: Pi and the Claude Agent SDK have the same default Claude model.
- Mistakes that were silent now say so: a change no interaction is on (with the closest name), a wrong path to `intent.yaml` or one the Substation is not given, an async policy, a missing Claude Agent SDK, `substation check` on a folder that is not there, and an eval that plays nothing.
- Node's "SQLite is an experimental feature" warning is no longer the first line you see.

## 0.1.1

- The first version people can install and add to their own app: `substation guide` prints the guide for coding agents.
