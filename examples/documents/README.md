# Documents

A contract with a comment pane. Select text, tag `@agent` in a comment, and the agent's edits arrive in the document as tracked changes for you to accept or reject. Built on the ready-made kits, so the app writes no tools of its own.

```bash
npm run dev:documents        # from the repo root; http://localhost:5173
```

## What it shows

- **Edits as tracked changes.** The agent never rewrites the document. Each edit quotes the exact text it replaces and waits in place, struck through and underlined, until a person accepts it.
- **Rules your users set.** On the Approval rules page a person decides, per document or per section, whether the agent's edits apply directly, need approval, or are never allowed. The engine checks every edit against them.
- **The agent asks first** when the comment says so, and continues with the answer.
- **A follow-up while it works.** A second comment in the thread reaches the run that is already working, instead of starting another.

## What to type

Select "two (2) times" in §7 and comment `@agent align this with our liability cap in the playbook`. The agent reads the playbook and proposes edits to §7 and §12. Try the same after setting a rule on the Approval rules page, or add "ask me first" to the comment.

With no API key a mocked model plays the agent and knows this request. For real answers, copy `.env.example` to `.env` and set a key.

## Files

| | |
| --- | --- |
| `server/db.ts`, `server/seed.ts` | The data: documents, comments and approval rules in SQLite, and the contract and playbook they start with |
| `server/api.ts` | The routes the page calls |
| `agent/tools.ts` | The kits on this app's data: `textDocuments` (read, propose an edit) and `commentThreads` (the trigger, the reply) |
| `agent/interactions.ts` | One interaction, `comment.mention` |
| `agent/station.ts`, `server.ts` | `new Substation({ interactions, api })` and `station.serve()` |
| `src/pages/DocPage.tsx` | The document with tracked changes and the comment pane |
| `src/pages/RulesPage.tsx` | The approval rules |
| `test/documents.test.ts` | The agent's side on a real engine |
