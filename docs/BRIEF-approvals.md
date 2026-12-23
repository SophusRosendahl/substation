# Brief addendum: approvals

This adds to `docs/BRIEF.md`. Read it before continuing; it changes the contract, the engine, the client and the demo UI.

## The decision

There are two kinds of approval, and they live in different places.

1. **Policy approval of an action's effect** (`propose`) — already in the design. Owned by the engine, enforced whatever the harness, non-blocking for the agent. No change.
2. **The agent asking first** ("rewrite or just flag it?", "this affects 40 contracts — go ahead?"). Most harnesses have a native mechanism for this. **We plug into it rather than replace it:**
   - The engine owns the **approval request**: an artifact that is logged, shown in the app UI at its target and survives reloads.
   - The harness owns **pausing and resuming**.
   - The harness adapter connects the two: harness asks → engine creates the request → human answers in the app → adapter feeds the answer back through the harness's own resume mechanism.
   - `request_approval` is a built-in tool **only as a fallback** for harnesses without a native mechanism (Pi).

Approval of a harness's *own* tools (e.g. a shell command inside the harness) is not ours; leave it to the harness.

**Signing off a step of a workflow is neither.** When an app runs work in steps (the `workflowSteps` kit: the agent does a step, people sign it off, then the next step starts), a sign-off is a person's change to the step, recorded with `engine.record()` like any other: not a proposal (the agent's work in the step is already applied, within its policies) and not an approval request (nobody is waiting on an answer in a run). Who must sign off is the app's rule (`signOff(step, flow)`); a person's @agent comment on a step in review hands it back to the agent and clears its sign-offs.

## Contract changes (`packages/core/src/contract.ts`) — do these now, in step 2

- **New artifact type, `approval`:**

  ```ts
  export type ApprovalStatus = "pending" | "answered" | "expired";
  export interface ApprovalRequest {
    id: string;
    run: string;
    question: string;
    options?: string[];          // buttons in the UI; free text if absent
    target?: ArtifactRef;        // where the UI shows it (thread, task, doc)
    source: "harness" | "tool";  // native harness hook, or the request_approval fallback
    status: ApprovalStatus;
    answer?: { choice?: string; text?: string; by: Principal };
    createdAt: string;
    expiresAt?: string;
  }
  ```

  Changes go in the log as usual: `approval:<id>` with `created`, `answered`, `expired`.
- **Run status:** add `awaiting_approval` for a run whose harness is paused waiting on an answer.
- **Built-in tool:** add `request_approval` to `BUILTIN_TOOLS` (input: `question`, optional `options`, optional `target`). It creates the request and returns `{ status: "executed", output: { approvalId } }`. The agent should then call `finish({ outcome: "needs_input" })`.
- **Routes in `HttpContract`:**
  - `POST /runs/:runId/approvals` — the harness adapter creates a request.
  - `GET /approvals/:approvalId?wait=<ms>` — long-poll for the answer.
  - `POST /approvals/:approvalId/answer` — the app records the human's answer.
  - `GET /approvals?target=:artifact` — current state on load.

## Engine (step 2)

- **Creating a request:** store it, emit `approval:<id> created`, and set the run to `awaiting_approval` if the run is still active.
- **Answering:** store the answer, emit `approval:<id> answered`, and wake any long-poll.
- **Continuation runs:** if the original run already ended with `needs_input`, an answer starts a **continuation run** of the same interaction. Its context package adds `continuation: { previousRun: { id, summary }, approval }`. This is the default path and works with every harness.
- **Expiry:** requests carry an optional `expiresAt`; the engine marks them `expired` and emits the event.

## Client and adapters (step 3)

- **TypeScript client:** add `requestApproval({ question, options, target, timeoutMs })`. It creates the request and long-polls; it returns `{ answer }` or `{ timedOut: true }`.
- **Each harness adapter** maps the harness's native approval hook to `requestApproval`. Verify each hook against the harness's current docs; don't guess:
  - Pi: no native hook → expose the `request_approval` tool.
  - Later: LangGraph `interrupt()`/resume, the Claude Agent SDK permission callback, MCP elicitation for Hermes/MCP clients.
- **No double approval:** adapters must configure the harness so Substation tools never trigger the harness's own approval prompt. Engine policy already covers them, without blocking.
- **Waiting has a limit:** default `timeoutMs` 10 minutes, configurable. On timeout the adapter stops waiting and ends the run with `finish({ outcome: "needs_input", summary })`. The request stays pending; a later answer starts a continuation run.

## React and demo (step 4)

- **Hook:** add `useApprovals(target)` to `packages/react`. It returns pending requests and an `answer(id, { choice | text })` function, and stays live via SSE.
- **Demo:** in the comment thread, render a pending request as the agent's question with option buttons (or a text box). Answering continues the work.
- **Scripted test:** a mocked-model scenario where the agent calls `request_approval`, finishes with `needs_input`, the test answers, and a continuation run produces a proposal.

## Don't

- Don't block the engine or hold a request open without a timeout.
- Don't route policy approvals (`propose`) through this mechanism; proposals stay as they are.
- Don't build approval UI components into the framework; the demo app renders them.
