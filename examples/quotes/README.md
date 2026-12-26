# Quotes

A sales quote made in three steps: intake, offer, PDF. The agent does each step, a person signs it off, and only then does the next step start.

```bash
npm run dev:quotes        # from the repo root; http://localhost:5173
```

## What it shows

- **Work in steps that people sign off.** The `workflowSteps` kit hands one step at a time to the agent and holds the next until the people named for it have approved.
- **Who signs depends on the work.** A discount over 15% needs the sales manager too. That is one function in `agent/tools.ts` (`signOff`).
- **Every value has a source.** The agent fills the intake field by field and says where each value came from; what the email does not say is marked missing, not guessed.
- **A comment hands the step back.** `@agent the delivery address is …` on a step, and the agent corrects it.

## What to type

Click "Use the example email" and start the quote. The agent fills the intake from the email and reports the delivery address missing. Comment `@agent the delivery address is Storgata 1, Oslo`, then approve each step. On the offer, try `@agent make the desk discount 15%`.

With no API key a mocked model plays the agent and knows this example. For real answers, pick a real model when `npm run dev` asks, or set a key in `.env` (see `.env.example`).

## Files

| | |
| --- | --- |
| `server/db.ts`, `server/seed.ts` | The quotes in SQLite; the catalogue, price rules and people |
| `server/api.ts`, `server/pdf.ts` | The routes the page calls; the PDF |
| `agent/tools.ts` | The `workflowSteps` kit with this app's three steps, and its two own tools: `set_offer_lines` and `make_pdf` |
| `agent/interactions.ts` | One interaction per step, and one for a comment on a step |
| `agent/station.ts`, `server.ts` | `new Substation({ interactions, api })` and `station.serve()` |
| `src/QuotePage.tsx` | The page: the steps, their fields, sign-off and comments |
| `test/quotes.test.ts` | The agent's side on a real engine |
