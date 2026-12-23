# Tickets

A small ticket tracker where tagging `@agent` on a ticket makes the agent do the work. The shortest complete Substation app, about 300 lines. The [stories](../../docs/tutorials/README.md) walk through it.

```bash
npm run dev:tickets        # from the repo root; http://localhost:5173
```

| Comment | What happens |
| --- | --- |
| `@agent take this one` | The agent takes the ticket, comments, and hands it back in review |
| `@agent close this` | Closing waits for you: a proposal with Accept and Reject |
| `@agent take this one, and ask me who should review it` | The agent asks, and continues with your answer |

With no API key the mocked model plays the agent and knows these three. For real answers, copy `.env.example` to `.env` and set a key.

## Files

| | |
| --- | --- |
| `server/tickets.ts` | The data (in memory), and the two changes anyone makes: one schema and one function for people and the agent |
| `server/api.ts` | The routes the page calls |
| `agent/tools.ts` | `update_ticket` (closing needs a person's approval) and `comment_on_ticket` |
| `agent/interactions.ts` | What the agent reads (`ticket`) and what wakes it (`ticket.mention`) |
| `agent/os.ts`, `server.ts` | `new AgentOS({ interactions, api })` and `os.serve()` |
| `src/TicketPage.tsx` | The page: its saves in `useAgentic`, plus `<Proposals>` and `<Questions>` |
| `test/tickets.test.ts` | The agent's side on a real engine |
