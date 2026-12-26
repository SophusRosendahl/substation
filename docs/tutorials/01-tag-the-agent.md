# 1. Give the agent a ticket

Sam runs a small team with a ticket board. Some tickets are writing work: summarise the feedback, draft the release notes, write the welcome email. Sam wants to hand those to an agent the way you hand them to a colleague: make it the owner, and see the result when it is done.

## See it

```bash
npm run dev:tickets        # http://localhost:5173
```

Open **Summarise the customer feedback** and set **Owner** to **Agent**.

The card shows what the agent is doing ("Reading feedback.md…"). A comment from the agent appears, and the ticket moves to **Done**. Open **Agent's files**: `summary.md` holds the top themes from `feedback.md`, with a quote each. **Download** saves it.

No API key is involved: a mocked model plays the agent, so its draft is scripted. Everything else is real: the page, the tools, the checks and the log.

## How it works

Three places connect the app to the agent. The rest of the app does not know the agent exists.

### The API records what people do

Each route that changes a ticket records the change in the event log ([`server/api.ts`](../../examples/tickets/server/api.ts)):

```ts
"PATCH /tickets/:id": async ({ params, body, station }) => {
  const change = await body(ticketChange);
  const ticket = changeTicket(params.id!, change);
  await station.record({ artifact: `ticket:${ticket.id}`, change: change.owner ? "assigned" : "updated", actor: user, meta: { owner: ticket.owner } });
  return ticket;
},
```

`ticket:t_1` + `assigned` is the event `ticket.assigned`. The comment route records `ticket.commented`, marked when the comment tags `@agent`. The page only calls the API, and `useAgentic(\`ticket:${id}\`)` gives it the agent's latest run on the ticket: that is the status line.

### The tools say what the agent can do

A tool is the same function a person's change goes through, with a description for the agent and a policy ([`agent/tools.ts`](../../examples/tickets/agent/tools.ts)):

```ts
export const createFileTool = defineTool({
  name: "create_file",
  description: "Create a Markdown file with your work. People can open and download it.",
  input: z.object({ name: fileName, content: z.string().max(100_000) }),
  target: ({ name }) => `file:${name}`,
  label: ({ name }) => `Created ${name}`,
  policy: "auto",
  execute: ({ name, content }) => ({ name: createFile(name, content).name }),
});
```

`createFile` lives in [`server/workspace.ts`](../../examples/tickets/server/workspace.ts), the agent's one folder of Markdown files. Its file-name schema allows no folders and no other file types, so the agent cannot write anything else.

### The interaction ties them together

What wakes the agent, what it reads first, and what it may do ([`agent/interactions.ts`](../../examples/tickets/agent/interactions.ts)):

```ts
export const ticketAssigned = defineInteraction({
  name: "ticket.assigned",
  trigger: { on: "ticket.assigned", when: (e) => e.meta?.owner === "Agent" },
  context: [ticket, files],
  instructions: "A person assigned this ticket to you. …",
  tools: [updateTicket, commentOnTicket, readFileTool, createFileTool, editFileTool, deleteFileTool],
});
```

A second interaction, `ticket.mention`, does the same for a comment that tags `@agent`. The server takes two lines ([`agent/station.ts`](../../examples/tickets/agent/station.ts), [`server.ts`](../../examples/tickets/server.ts)):

```ts
export const station = new Substation({ interactions: Object.values(interactions), api });
await station.serve({ app: import.meta.dirname });
```

`serve` runs the pages, the app's API, the engine and the agent's worker on one port.

## Your turn

- **Use a real model.** Stop the app, run `npm run dev:tickets` again, and pick **A real model** when it asks. Now create a ticket for the agent that asks for anything: "Write a FAQ for the CSV export".
- **Change what the agent is told.** Edit `instructions` in `agent/interactions.ts`. The server restarts on save.
- **See what the agent saw.** `npm run check` lists every interaction with its tools and policies. The log keeps the prompt and every tool call of a run: `curl localhost:5173/substation/runs?target=ticket:t_1`.

Next: [Let it act, within limits](02-within-limits.md).
