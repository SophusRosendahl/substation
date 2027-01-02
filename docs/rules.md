# The rules

For people changing Substation. Building an app? See the [guide](guide.md).

`AGENTS.md` has each rule in a line. This is the full text, with the reasons and the edge cases. The numbers match. The decisions behind them are in [design.md](design.md).

## 1. One way to do each thing

Use `defineInteraction`, `defineTool` and `defineResolver`. Do not add alternatives: a coding agent that finds two ways will mix them.

## 2. Objects, not names

Interactions reference tool and resolver objects, never their names as strings. A typo is then a compile error, and `npm run check` can see what is used.

## 3. Tool names are snake_case

A tool's name is what the agent sees, the same on every harness.

## 4. An event is a change to an artifact

Reads, progress lines and tool calls are not events; they go in the run's detail. A tool that only reads is `defineTool({ readOnly: true, ... })`: the engine records the call and logs no event.

## 5. The engine enforces policy

Never the harness, never the UI. Use `propose` for anything that changes what a person wrote, unless told otherwise.

## 6. Errors state the fix

Errors thrown in `check` or `execute` reach the agent as tool errors, so write them for the agent. Validate your API's request bodies with zod, and word the failures with `formatZodError` from `@substation-ai/engine`.

## 7. No Vercel dependencies

No Next.js, no Vercel AI SDK, in any package or example.

## 8. Edits target exact quotes, not positions

When a tool's input can go out of date, give it a `check` that throws an error stating the fix. It runs before the call is applied or proposed, and again on approval, where a failure marks the proposal `stale` with the message as `staleReason`. In `execute`, throw `StaleError` for the same case.

## 9. The agent's own changes never wake it

Events whose actor is an agent never trigger interactions, so there are no loops. Neither do the engine's own `run`, `proposal` and `approval` events. People's changes are recorded from the page with `useAgentic` (`@substation-ai/react`); server code records with `station.record()` (`station` in an API route's context).

## 10. Artifact refs and `meta`

- Keep `meta` to small scalars (strings up to 200 characters). An event says what changed; the agent reads the content from the app.
- `meta.target` routes an event to the artifact it concerns.
- A tool's `target` is the artifact it changes, where the UI shows the result (`doc:<docId>` for an edit, `thread:<threadId>` for a reply).
- A tool's `within` is the artifact the target belongs to. The engine writes it into the change event's `meta.target` (a reply is within `doc:<docId>`), so a page needs one watch for people's changes and the agent's.
- Split refs with `parseArtifact(ref)`, not `split(":")`.

## 11. Two kinds of approval, never mixed

- A **proposal** is policy approval of a tool call's effect (`propose`). The agent does not wait.
- An **approval request** (`approval:<id>`) is the agent asking first. The engine owns the request; the harness owns pausing and resuming.

A harness with its own "ask the user" tool (the Claude Agent SDK's AskUserQuestion, Hermes's clarify) names it at claim (`ask`), and its adapter maps it to `client.requestApproval()`. Only harnesses without one (Pi, the NeMo Agent Toolkit) get the built-in `request_approval` tool. Never let a Substation tool trigger the harness's own approval prompt.

## 12. Your users' rules are a policy function

A rule a person sets in the app ("edits to §12 need approval") belongs in a policy function that reads app data and returns `{ decision, reason }`. See `policy` in `packages/kits/src/text.ts`, which an app feeds through `textDocuments(store, { rules, fallback })`. The user's rules override the app's defaults: put the default in the branch where no rule applies. Never enforce rules in the harness or the UI.

## 13. One way to resume, one way to add input

An answer to a run that ended `needs_input` starts a continuation run, with `continuation` in its context package. New input for a running run reaches its agent only through a refused `finish` (`code: "new_input"`), and only for a harness that claimed with `midRun`. Never interrupt a running agent.

## 14. The engine words what the model reads

The engine compiles the prompt, the tool descriptions and the result text. Adapters pass `pkg.prompt`, `pkg.tools` and `result.text` on unchanged; they never word prompts, policy notes or results of their own. To change what the model reads, change `packages/core/src/prompt.ts` or `tools.ts`, for every harness at once.

## 15. Policy functions are synchronous and fail closed

- One that throws or returns no decision denies the call.
- They run on every call and again on approval, with `ctx.approvedBy` set.
- One verdict covers the whole call. When parts of one input need different outcomes, say in the tool's description that the agent should send them in separate calls.
- Tool specs and `npm run check` show such tools as `dynamic`. The `reason` goes back to the agent with the result.
