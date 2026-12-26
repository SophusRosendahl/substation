# 1. Tag the agent on a ticket

Sam runs a small ticket tracker. Tickets pile up faster than the team closes them, and most of them start the same way: someone has to pick the ticket up, look into it, and write down what they found. Sam wants to hand that part to an agent, from where the work already is: the ticket.

## See it

```bash
npm run dev:tickets        # http://localhost:5173
```

Open **Login fails on Safari** and comment:

```
@agent take this one
```

The ticket moves to *in progress* and is assigned to the agent. A comment from the agent appears. Then the ticket moves to *in review* and comes back to Sam. The line above the comments shows what the agent is doing while it works.

No API key is involved: a mocked model plays the agent, so its comment is scripted. Everything else is real: the page, the tools, the checks and the log.

## How it works

Three files connect the app to the agent. The rest of the app does not know the agent exists.

### The page says what people do

The ticket page already had two saves: add a comment, change the status. `useAgentic` wraps them ([`src/TicketPage.tsx`](../../examples/tickets/src/TicketPage.tsx)):

```tsx
const agent = useAgentic(
  `ticket:${id}`,
  {
    commented: (body: string) => api.comment(id, body),
    updated: (status: string) => api.change(id, status),
  },
  { onChange: refresh },
);
```

The page calls `agent.commented(text)` where it used to call `api.comment(id, text)`. The save runs as before. Then the change is recorded in the event log as `ticket:t_1` + `commented`, and a comment that tags `@agent` is marked as one. `onChange` runs when anyone changes the ticket, the agent included, so the page stays current. `agent.run` is the agent's latest run on this ticket: that is the status line.

### The tools say what the agent can do

A tool is the same function a person's change goes through, with a description for the agent and a policy ([`agent/tools.ts`](../../examples/tickets/agent/tools.ts)):

```ts
export const commentOnTicket = defineTool({
  name: "comment_on_ticket",
  description: "Add a comment to the ticket: what you did, what you found, or what you need from the person.",
  input: z.object({ ticketId, body: z.string().min(1).max(4000) }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  label: () => "Commented",
  policy: "auto",
  execute: ({ ticketId, body }) => addComment(ticketId, "Agent", body),
});
```

`addComment` is the function the API route calls for a person. The agent gets no second path into the data.

### The interaction ties them together

What wakes the agent, what it reads first, and what it may do ([`agent/interactions.ts`](../../examples/tickets/agent/interactions.ts)):

```ts
const ticket = defineResolver({
  name: "ticket",
  resolve: ({ trigger }) => getTicket(parseArtifact(trigger.artifact).id),
});

export const ticketMention = defineInteraction({
  name: "ticket.mention",
  trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true },
  context: [ticket],
  instructions: "A person tagged you on this ticket. …",
  tools: [updateTicket, commentOnTicket],
});
```

And the server is two lines ([`agent/station.ts`](../../examples/tickets/agent/station.ts), [`server.ts`](../../examples/tickets/server.ts)):

```ts
export const station = new Substation({ interactions: Object.values(interactions), api });
await station.serve({ app: import.meta.dirname });
```

`serve` runs the pages, the app's API, the engine and the agent's worker on one port.

## Your turn

- **Use a real model.** Copy `examples/tickets/.env.example` to `.env`, set `ANTHROPIC_API_KEY`, and restart. Now `@agent` answers what you actually ask. Try `@agent what would you check first?`
- **Change what the agent is told.** Edit `instructions` in `agent/interactions.ts`. The server restarts on save.
- **See what the agent saw.** `npm run check` lists every interaction with its tools and policies. The prompt and every tool call of a run are kept in the log: `curl localhost:5173/substation/runs?target=ticket:t_1`.

Next: [Let it act, within limits](02-within-limits.md).
