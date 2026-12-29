# Bring it to your own app

Four steps add an agent to an app you already have, whatever its items are: orders, documents, support cases, pull requests.

```bash
npm install @substation-ai/engine @substation-ai/react zod
npm install -D vite tsx        # to serve the page, and to run TypeScript
```

This is for a React app built with Vite, which `station.serve()` serves for you. For another server, see [Keeping your own server](guide.md#keeping-your-own-server) in the guide.

## An app you already have

Say the app has support cases, a page that shows one, and an API with `GET /cases/:id` and `POST /cases/:id/replies`.

**1. Write your routes as an `appApi`** (or move them into one):

```ts
// server/api.ts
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
export const station = new Substation({ interactions: Object.values(interactions), api });

// server.ts, next to your index.html
await station.serve({ app: import.meta.dirname });
```

`npx substation check` tells you whether it is wired correctly. Run the app with `npx tsx server.ts` and write `@agent` in a reply. With no API key the mocked model answers and says which tools it would use: enough to see that the page, the API and the agent are connected. Add a key for real work.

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
