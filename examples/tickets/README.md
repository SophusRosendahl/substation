# Tickets

A small ticket tracker where tagging `@agent` on a ticket makes the agent do the work. The smallest complete Substation app: copy it to start your own.

```bash
npm run dev:tickets        # from the repo root; http://localhost:5173
```

## What it shows

One place where a person hands work to the agent (a comment), and two things the agent may do (change the ticket, comment on it). Nothing else: no approvals, no questions. [Tutorial 2](../../docs/tutorials/02-within-limits.md) and [tutorial 3](../../docs/tutorials/03-ask-first.md) add those, a few lines each.

## What to type

Open a ticket and comment `@agent take this one`. The agent takes the ticket, comments with what it did, and hands it back to you in review. A comment without `@agent` starts nothing.

With no API key a mocked model plays the agent. For real answers, pick a real model when `npm run dev` asks, or set a key in `.env` (see `.env.example`).

## Files

| | |
| --- | --- |
| `server/tickets.ts` | The data (in memory), and the two changes anyone makes: one schema and one function for people and the agent |
| `server/api.ts` | The routes the page calls |
| `agent/tools.ts` | `update_ticket` and `comment_on_ticket` |
| `agent/interactions.ts` | What the agent reads (`ticket`) and what wakes it (`ticket.mention`) |
| `agent/station.ts`, `server.ts` | `new Substation({ interactions, api })` and `station.serve()` |
| `src/TicketPage.tsx` | The page: its saves in `useAgentic` |
| `test/tickets.test.ts` | The agent's side on a real engine |
