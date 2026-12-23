# 3. When it needs to ask

Some tickets cannot be finished from what is written in them. A person would ask. Sam wants the agent to do the same: stop, ask on the ticket, and carry on with the answer, instead of guessing.

## See it

With `npm run dev:tickets` running, open **Update the onboarding email** and comment:

```
@agent take this one, and ask me who should review it
```

The agent takes the ticket, then a question appears above the comments: **Who should review this when I'm done?** with **Sam** and **Alex** as buttons. Press **Alex**. The agent finishes the work and the ticket lands *in review* with Alex.

## How it works

You wrote nothing for this. Asking is built in: every agent can ask the person a question, with options, and the engine keeps the question until someone answers.

The agent's instructions say when to use it ([`agent/interactions.ts`](../../examples/tickets/agent/interactions.ts)):

```ts
"If the comment leaves open something only they can decide, ask them before you act.",
```

The page shows open questions with one component ([`src/TicketPage.tsx`](../../examples/tickets/src/TicketPage.tsx)):

```tsx
<Questions target={`ticket:${id}`} />
```

What happens between the question and the answer depends on the harness, and you do not need to care. Some harnesses wait inside the run. Others end the run, and the answer starts a new one that continues where the first stopped. A question can wait for a minute or a week: it is in the log, not in a process's memory.

## A question is not an approval

Stories 2 and 3 look alike on the page, and they are different things:

| | Story 2: a proposal | Story 3: a question |
| --- | --- | --- |
| Who decides it happens | The engine, from the tool's policy | The agent, when it is unsure |
| What the person answers | Accept or reject one exact change | Pick an option, or write an answer |
| What happens next | The change is made as proposed | The agent continues with the answer |

Use a policy for what must never happen without a person. Use instructions for when the agent should check with someone.

## Your turn

- **With a real model** (a key in `examples/tickets/.env`), leave something open: `@agent hand this to whoever owns billing`. The agent asks who that is.
- **Change when it asks.** Edit the instruction line, for example: "Always ask before assigning a ticket to someone other than the person who tagged you."

Next: [Bring it to your own app](04-your-own-app.md).
