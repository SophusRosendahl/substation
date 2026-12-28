# Quotes

Crumb & Co. rents out food trucks. Jonas writes: Mia turns 8, and she has demanded a taco truck. The agent turns his email into a quote in three steps, and a person signs each one off.

```bash
npm run dev:quotes        # from the repo root; http://localhost:5173
```

A short guide walks you through it the first time. Skip it at any point; **Start the guide** in the sidebar brings it back.

## What to try

1. Click **Use the example email** and start the quote. The agent fills in the party and shows where each value came from. Jonas forgot the place and any allergies, so both are marked missing and the agent asks.
2. Comment `@agent it's in our garden, Elm Road 4, and Mia's cousin can't have nuts`, then approve.
3. On the menu, try `@agent use the peanut caramel churros`. The app refuses: a guest is allergic.
4. Try `@agent make the truck discount 20%`. Over 15%, Lena has to approve too: pick Lena under "You are".
5. Approve, and the agent makes the PDF and drafts the email to Jonas. Nothing is sent.

Or start with just `birthday, help!`. The agent makes nothing up: it asks for the day, the number of guests and the place.

With no API key a scripted agent plays along. It reads simple requests in your own words; a real model takes anything: pick one when `npm run dev` asks, or set a key in `.env` (see `.env.example`).

## What it shows

- **Work in steps that people sign off.** The `workflowSteps` kit hands one step at a time to the agent and holds the next until the people named for it have approved.
- **Missing is not guessed.** The agent says where each value came from, or that nobody said. A party without a date, guests or place cannot be approved (`blocked` in `agent/tools.ts`).
- **Rules that hold for any model.** Nothing a guest is allergic to gets on the menu, and no discount goes over 30%: the policy of `set_menu`.
- **Who signs depends on the work.** A discount over 15% needs Lena too: one function, `signOff`.
- **A comment hands the step back.** `@agent …` on a step, and the agent changes that and keeps the rest.

## Files

| | |
| --- | --- |
| `server/db.ts`, `server/seed.ts` | The quotes in SQLite; the trucks, the menu, the price rules and people |
| `server/api.ts`, `server/pdf.ts` | The routes the page calls; the PDF |
| `agent/tools.ts` | The `workflowSteps` kit with this app's three steps, and its two own tools: `set_menu` and `make_pdf` |
| `agent/interactions.ts` | One interaction per step |
| `agent/intent.yaml` | Three cases the agent must get right: ask about allergies, no nuts, Lena signs a big discount. `npm run eval -w quotes -- --mock` plays them; [notebook 4](../../tutorials/4-evals-and-swaps.ipynb) explains them |
| `agent/station.ts`, `server.ts` | `new Substation({ interactions, api })` and `station.serve()` |
| `src/Guide.tsx` | The walkthrough |
| `src/QuotePage.tsx` | The page: the steps, their fields, sign-off and comments |
| `test/quotes.test.ts` | The agent's side on a real engine |
