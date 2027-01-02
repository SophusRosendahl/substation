# Tickets

A small ticket board where the agent is one of the team. Give it a ticket and it does the work, writes the result in a Markdown file, and moves the ticket to Done. The smallest complete Substation app: copy it to start your own.

```bash
npm run dev:tickets        # from the repo root; http://localhost:5173
```

A short guide walks you through it the first time. Skip it at any point; **Start the guide** in the sidebar brings it back.

## What it shows

- **A board.** Tickets are Active or Done. Each has an owner: Sam, Alex or the agent. Create tickets, pick an owner, and delete tickets (only people can delete).
- **Give the agent a ticket.** Make it the owner, when you create the ticket or later. That wakes it. A comment that tags `@agent` does too.
- **The agent has a workspace.** One folder of Markdown files, `data/files`, with no sub-folders. Its tools read, create, edit and delete them. A ticket lists the files written for it, and **Agent's files** has them all. Delete the `data` folder to start over.
- **One rule, three outcomes.** The agent moves its own tickets at once. Moving someone else's waits for your approval. Giving a ticket to a person is refused. That is the policy of `update_ticket` in `agent/tools.ts`.

## What to type

Open **Summarise the customer feedback** and set the owner to **Agent**. The agent reads `feedback.md`, writes the themes into `summary.md`, comments, and the ticket moves to Done. Then open **Agent's files** to read the summary or download it.

Or create a ticket with the agent as its owner, e.g. "Write the changelog" with "What shipped: dark mode, and a faster editor." in the description. Then try the rule on another ticket: `@agent close this` waits for you to accept it, and `@agent give this to Alex` is refused. A comment that does not tag `@agent` starts nothing.

With no API key, a scripted agent takes its place. It works through any ticket and says its draft is scripted. For real answers, pick a real model when `npm run dev` asks, or set a key in `.env` (see `.env.example`).

## Files

| | |
| --- | --- |
| `server/tickets.ts` | The tickets (in `data/tickets.json`), and the changes anyone makes: one schema and one function for people and the agent |
| `server/workspace.ts` | The agent's files: one folder, Markdown only |
| `server/api.ts` | The routes the page calls; each person's change is recorded here, which is what wakes the agent |
| `agent/tools.ts` | `update_ticket`, `comment_on_ticket`, and the file tools `read_file`, `create_file`, `edit_file`, `delete_file` |
| `agent/interactions.ts` | What the agent reads (`ticket`, `files`) and what wakes it (`ticket.assigned`, `ticket.mention`) |
| `agent/intent.yaml` | What the agent should do, by example: take a ticket, ask before closing someone else's, never hand out work. `npm run eval -w tickets -- --mock` plays the cases |
| `agent/station.ts`, `server.ts` | `new Substation({ interactions, api, intent })` and `station.serve()` |
| `src/Guide.tsx` | The walkthrough |
| `src/App.tsx`, `src/TicketPanel.tsx`, `src/Files.tsx` | The board, one ticket, and the agent's files |
| `test/tickets.test.ts` | The agent's side on a real engine |
