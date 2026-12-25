# Shifts

A café's weekly shift schedule that a manager and an agent keep together. The lead Substation demo: the agent's work is blocks moving on a grid, not text.

```bash
npm run dev:shifts        # from the repo root; http://localhost:5173
```

Write in the chat on the right (or tap one of the examples):

| Write | What happens |
| --- | --- |
| `Maria is out Thursday, cover her shift` | The agent marks Maria off, looks up who is free, and gives the shift to Jonas. Applied at once: Maria cannot work it. |
| `Find someone to swap Jonas's Tuesday evening` | The agent finds Aisha. Jonas can still work the shift, so the change waits: a dashed shift in Aisha's row with **Accept** and **Reject**. |
| `Give Saturday evening to Lena` | Refused: Lena would be over her hours. The agent says who could take it instead. |

With no API key, a scripted agent plays the agent. It reads requests loosely ("Maria is out", "Tom is sick on Friday", "give the open Sunday shift to Aisha") and answers in a line. For anything else, pick a real model when `npm run dev` asks (or set a key in `.env`): then the same tools handle whatever you ask ("build me a fair weekend rota", "who is under their hours?").

## The rules, and where they live

| Rule | Decision | Where |
| --- | --- | --- |
| A person takes a shift only with the role, on a day they work, once a day, within their weekly hours | `deny` | `whyNot` in `server/schedule.ts`: `assignShift` refuses with it, and the tool's policy refuses the agent's call |
| Nobody loses a shift they can work without the manager's say | `propose` | The policy of `assign_shift` in `agent/tools.ts` |
| Everything else | `auto` | |

## Files

| | |
| --- | --- |
| `server/schedule.ts` | The week, the people and the chat (in memory), and the changes anyone makes: one schema and one function for people and the agent |
| `server/api.ts` | The routes the page calls |
| `agent/tools.ts` | `find_available`, `assign_shift` (with the policy), `set_time_off`, `reply_in_chat` |
| `agent/interactions.ts` | What the agent reads (`request`, `schedule`) and what wakes it: a chat message (`schedule.chat`) |
| `agent/station.ts`, `server.ts` | `new Substation({ interactions, api })` and `station.serve()` |
| `src/App.tsx` | `useAgentic` for the chat message, `useProposals` for the dashed shifts |
| `src/Chat.tsx` | The chat |
| `src/Week.tsx` | The grid |
| `test/shifts.test.ts` | The three decisions on a real engine |
