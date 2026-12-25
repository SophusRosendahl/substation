# 3. When it needs to ask

Some tickets cannot be finished from what is written in them. A person would ask. Sam wants the agent to do the same: stop, ask on the ticket, and carry on with the answer, instead of guessing.

## Add it

Asking is built in: every agent can ask the person a question, with options, and the engine keeps the question until someone answers. The app decides two things.

Where the question shows. In [`src/TicketPanel.tsx`](../../examples/tickets/src/TicketPanel.tsx), import `Questions` from `@substation-ai/react` and put it above the comments:

```tsx
<Questions target={`ticket:${id}`} />
```

And when the agent should ask. Add a line to `work` in [`agent/interactions.ts`](../../examples/tickets/agent/interactions.ts):

```ts
"If the ticket leaves open something only the person can decide, ask them before you start.",
```

If you skipped tutorial 2, also add `import "@substation-ai/react/styles.css";` to `src/main.tsx`.

## See it

Open **Draft the welcome email** and comment:

```
@agent take this, and ask me which tone first
```

The agent takes the ticket. Then a question appears above the comments: **Which tone should I write it in?**, with **Friendly** and **Formal** as buttons. Press **Formal**. The agent writes the draft in that tone, and the ticket moves to Done.

## How it works

What happens between the question and the answer depends on the harness, and you do not need to care. Some harnesses wait inside the run. Others end the run, and the answer starts a new one that continues where the first stopped. A question can wait for a minute or a week: the log keeps it, not a process's memory.

## A question is not an approval

Tutorials 2 and 3 look alike on the page, and they are different things:

| | Tutorial 2: a proposal | Tutorial 3: a question |
| --- | --- | --- |
| Who decides it happens | The engine, from the tool's policy | The agent, when it is unsure |
| What the person answers | Accept or reject one exact change | Pick an option, or write an answer |
| What happens next | The change is made as proposed | The agent continues with the answer |

Use a policy for what must never happen without a person. Use instructions for when the agent should check with someone.

## Your turn

- **With a real model**, leave something open: create a ticket for the agent that says "Write the announcement for our launch". The agent asks what is launching.
- **Change when it asks.** Edit the instruction line, for example: "Always ask before deleting a file you did not create."

Next: [Bring it to your own app](04-your-own-app.md).
