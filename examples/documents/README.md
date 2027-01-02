# Documents

One contract with a comment pane. Highlight text, right-click to comment, and tag `@agent` when you want the agent. Its edits arrive in the document as tracked changes for you to accept or reject. Built on the ready-made kits, so the app writes no tools of its own.

```bash
npm run dev:documents        # from the repo root; http://localhost:5173
```

A short guide walks you through it the first time. Skip it at any point; **Start the guide** in the sidebar brings it back.

## What it shows

- **The agent works only when tagged.** A comment without `@agent` starts nothing, and the agent never sees it unprompted. Once tagged, it reads the document's other comments too, so you can ask it to act on one.
- **Edits as tracked changes.** The agent never rewrites the document. Each edit quotes the exact text it replaces and waits in place, struck through and underlined, until a person accepts it. Every change the agent makes needs that approval.
- **The agent asks first** when the comment says so, and continues with the answer.
- **A follow-up while it works.** A second comment in the thread reaches the run that is already working, instead of starting another.

## What to type

After a short introduction, the guide's three tasks:

1. Highlight "thirty (30) days" in §3, right-click, and comment `Make this 45 days, our customers pay late.` Nothing happens: you didn't tag the agent.
2. Highlight "two (2) times" in §7 and comment `@agent cap liability at one year's fees, here and in §12`. The agent proposes edits to §7 and §12.
3. In the box at the top of the sidebar, comment `@agent implement the first comment`. The agent reads the other comments and suggests 45 days in §3.

Add "ask me first" to a comment and the agent asks before it edits.

With no API key, a scripted agent takes its place. It knows these requests. For real answers, pick a real model when `npm run dev` asks, or set a key in `.env` (see `.env.example`).

## Files

| | |
| --- | --- |
| `server/db.ts`, `server/seed.ts` | The data: the document and its comments in SQLite, and the contract it starts with |
| `server/api.ts` | The routes the page calls |
| `agent/tools.ts` | The kits on this app's data: `textDocuments` (read, propose an edit) and `commentThreads` (the trigger, the reply) |
| `agent/resolvers.ts` | `other_comments`: the document's other comments, for the agent once it is tagged |
| `agent/interactions.ts` | One interaction, `comment.mention` |
| `agent/station.ts`, `server.ts` | `new Substation({ interactions, api })` and `station.serve()` |
| `src/pages/DocPage.tsx` | The document with tracked changes and the comment pane |
| `src/components/CommentMenu.tsx` | Right-click on highlighted text: Comment |
| `src/components/Guide.tsx` | The introduction and the three guided tasks |
| `test/documents.test.ts` | The agent's side on a real engine |
