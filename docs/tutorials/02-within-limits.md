# 2. Let it act, within limits

The agent now picks up tickets. Sam's next worry is the obvious one: what stops it from closing a ticket nobody has looked at? Sam wants the agent to move work along on its own, and to leave the last step to a person.

## See it

With `npm run dev:tickets` running, open **Add CSV export to reports** and comment:

```
@agent close this, it shipped last week
```

The ticket does not close. A card appears above the comments: **Move to done**, with **Accept** and **Reject**. The agent comments that closing is yours to approve. Press **Accept** and the ticket is done.

## How it works

One line decides this. Every tool has a policy, and the engine checks it on every call ([`agent/tools.ts`](../../examples/tickets/agent/tools.ts)):

```ts
export const updateTicket = defineAction({
  name: "update_ticket",
  // …
  policy: ({ status }) =>
    status === "done"
      ? { decision: "propose", reason: "Closing a ticket needs a person's approval." }
      : { decision: "auto" },
  execute: ({ ticketId, ...change }) => changeTicket(ticketId, change),
});
```

A policy answers with one of three decisions:

| Decision | What happens |
| --- | --- |
| `auto` | The change is made at once. |
| `propose` | The change is kept as a proposal. `execute` runs only when a person accepts it. |
| `deny` | The call is refused, and the agent is told why. |

The agent is not trusted to follow this. The engine sits between the agent and `execute`, whichever harness or model runs the agent. The agent is told the outcome ("proposed, waiting for approval") and carries on, so it can tell the person what is waiting.

The card on the page is one component ([`src/TicketPage.tsx`](../../examples/tickets/src/TicketPage.tsx)):

```tsx
<Proposals target={`ticket:${id}`} tool="update_ticket" direct={false} render={(call) => <>{describe(call.input)}</>} />
```

`render` draws the change from the tool's input, so a proposal can look like whatever it changes: a line of text here, a tracked change in a document editor.

## Your turn

- **Tighten it.** Change `"propose"` to `"deny"` and ask the agent to close a ticket again. No card appears. The reason reaches the agent, which says it may not close tickets.
- **Loosen it.** Return `{ decision: "auto" }` when the ticket is already *in review*. A policy is a function: it can read your data.
- **Let your users decide.** A policy can read rules that people set in your app ("closing needs approval on billing tickets"). The contract-review demo does this for document edits: `npm run dev:contract`, then the Rules page.

Next: [When it needs to ask](03-ask-first.md).
