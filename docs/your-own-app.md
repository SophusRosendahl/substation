# Bring it to your own app

Add an agent to an app you already have, whatever its items are: orders, documents, support cases, pull requests.

## Let your coding agent do it

Open your app in Claude Code, Cursor or another coding agent, and paste this, with your own words in the brackets:

> Add an AI agent to this app with Substation. Install `@substation-ai/engine`, `@substation-ai/react` and `zod`, then run `npx substation guide` and follow it.
>
> When I write @agent in a **[comment on an order]**, it should read the **[order]**, answer in a comment, and suggest changes that I accept or reject on the page.
>
> Keep the app working as it does now. Write two or three cases in `agent/intent.yaml`, run `npx substation check` and `npx substation eval --mock`, and tell me how to try it.

`substation guide` prints [the guide for coding agents](../packages/engine/AGENTS.md), which comes with the package.

## By hand, in four steps

```bash
npm install @substation-ai/engine @substation-ai/react zod
npm install -D vite tsx        # to serve the page, and to run TypeScript
```

This is for a React app built with Vite, with an Express server or none. For anything else, see [Keeping your own server](guide.md#keeping-your-own-server) in the guide.

Say the app has support cases, a page that shows one, and an API with `GET /cases/:id` and `POST /cases/:id/replies`.

**1. Export your server.** With Express, export the app and take out its `app.listen(...)`: Substation serves it, the page and the agent on one port, so the `/api` proxy in `vite.config.ts` can go too.

```ts
// server/api.ts
export const api = express();
api.get("/api/cases/:id", …);          // your routes, as they are
api.post("/api/cases/:id/replies", …);
```

No server yet? Write the routes with `appApi`:

```ts
export const api = appApi({
  "GET /cases/:id": ({ params }) => getCase(params.id!),
  "POST /cases/:id/replies": async ({ params, body }) => addReply(params.id!, user.name, (await body(replyInput)).body),
});
```

**2. Wrap the page's saves.** Name each by what happens to the item:

```tsx
const agent = useAgentic(`case:${id}`, { replied: (body: string) => api.reply(id, body) }, { onChange: refetch });
```

**3. Say what the agent may do, and what wakes it.** A tool wraps a function you already have. An interaction says which change wakes the agent, what it reads first and which tools it gets:

```ts
// agent/tools.ts
export const replyToCase = defineTool({
  name: "reply_to_case",
  description: "Reply to the customer on this case.",
  input: z.object({ caseId: z.string(), body: z.string().min(1) }),
  target: ({ caseId }) => `case:${caseId}`,
  policy: "propose", // a person approves what goes to a customer
  execute: ({ caseId, body }) => addReply(caseId, "Agent", body),
});

// agent/interactions.ts
const supportCase = defineResolver({ name: "case", resolve: ({ trigger }) => getCase(parseArtifact(trigger.artifact).id) });
export const caseMention = defineInteraction({
  name: "case.mention",
  trigger: { on: "case.replied", when: (e) => e.meta?.mentionsAgent === true },
  context: [supportCase],
  instructions: "A person tagged you on this case. Do what their newest reply asks.",
  tools: [replyToCase],
});
```

**4. Serve the app with Substation, and tag the agent.**

```ts
// agent/station.ts
import * as interactions from "./interactions.js";
export const station = new Substation({ interactions: Object.values(interactions), api, intent: new URL("./intent.yaml", import.meta.url) });

// server.ts, next to your index.html
await station.serve({ app: import.meta.dirname });
```

`npx substation check` tells you whether it is wired correctly.

Then say what the agent should do, by example. `npx substation intent` starts `agent/intent.yaml` for you; add a case:

```yaml
case.replied:
  cases:
    - input: "@agent tell them it ships on {day}"
      output:
        - reply_to_case: {}
          result: proposed
```

Run the app with `npx tsx watch server.ts` and write `@agent tell them it ships on Monday` in a reply. With no API key a mocked model plays your case: a real suggestion from your own function, waiting for your yes, in words that are not a real model's. Add a key and the agent writes its own. To show suggestions and progress on the page, add `<Proposals>` and `<AgentStatus>` ([the page, complete](../packages/engine/AGENTS.md#the-one-path)).

That is the whole integration: your data and your functions stay where they are, and the agent goes through them.

## A new app

Copy the [ticket tracker](../examples/tickets), the smallest complete app, and change it:

```bash
cp -r examples/tickets examples/my-app      # then set "name" in examples/my-app/package.json
npm install
npm run dev -w my-app
```

| To change | Edit |
| --- | --- |
| The data, and the changes people and the agent make | `server/tickets.ts` |
| The routes the page calls | `server/api.ts` |
| What the agent can do, and with whose approval | `agent/tools.ts` |
| What wakes the agent, and what it is told | `agent/interactions.ts` |
| The page | `src/` |

`npm run check -w my-app` tells you whether the agent's side is wired correctly, with the fix for anything that is not. To build with a coding agent, point it at [`AGENTS.md`](../packages/engine/AGENTS.md).

## Check it

Write what the agent should do as cases in `agent/intent.yaml`, and play them with `npx substation eval`: [notebook 4](../tutorials/4-evals-and-swaps.ipynb) shows how.

## Before other people use it

- **Say who is calling.** `new Substation({ identify: (req) => userOf(req) })` makes the signed-in person the actor of every change and approval. Without it the server trusts the browser, and listens on localhost only.
- **Pick a model.** A key in the app's `.env`, or `new Substation({ model, apiKey })`.
- **Pick a harness.** Pi by default; `harness: "claude-agent"`, `"hermes"` or `"nat"` runs the same app on another one. The Claude Agent SDK needs `npm install @anthropic-ai/claude-agent-sdk`; Hermes and the NeMo Agent Toolkit need [uv](https://docs.astral.sh/uv/).

More on each part: the [guide](guide.md).
