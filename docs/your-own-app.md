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

To let your coding agent find Substation by itself when a task fits, add the skill: `npx skills add SophusRosendahl/substation`.

## By hand, in four steps

```bash
npm install @substation-ai/engine @substation-ai/react zod
npm install -D vite tsx        # to serve the page, and to run TypeScript
```

This is for a React app built with Vite, with an Express server or none. Something else? See [Common questions](questions.md) and [Keeping your own server](own-server.md).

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

**2. Connect the page.** Import what the page needs:

```tsx
import { AgentStatus, Proposals, useAgentic } from "@substation-ai/react";
import "@substation-ai/react/styles.css";
```

Where the page shows one case, wrap its save function. Name it by what happens to the case:

```tsx
const agent = useAgentic(`case:${id}`, { replied: (body: string) => api.reply(id, body) }, { onChange: refetch });
```

Your form now calls `agent.replied(text)`. It saves as before, and tells Substation that `case.replied` happened. Then show what the agent does:

```tsx
<AgentStatus about={`case:${id}`} />
<Proposals target={`case:${id}`} tool="reply_to_case" render={(call) => <p>{(call.input as { body: string }).body}</p>} />
```

`AgentStatus` says what the agent is doing. `Proposals` shows its suggestions, with Accept and Reject.

**3. Say what the agent may do, and what wakes it.** A tool wraps a function you already have:

```ts
// agent/tools.ts
import { defineTool } from "@substation-ai/engine";
import { z } from "zod";
import { addReply } from "../server/cases.js";

export const replyToCase = defineTool({
  name: "reply_to_case",
  description: "Reply to the customer on this case.",
  input: z.object({ caseId: z.string(), body: z.string().min(1) }),
  target: ({ caseId }) => `case:${caseId}`,
  policy: "propose", // a person approves what goes to a customer
  execute: ({ caseId, body }) => addReply(caseId, "Agent", body),
});
```

An interaction says which change wakes the agent, what it reads first and which tools it gets. `trigger.on` is the name from step 2: `case` and `replied`.

```ts
// agent/interactions.ts
import { defineInteraction, defineResolver, parseArtifact } from "@substation-ai/engine";
import { getCase } from "../server/cases.js";
import { replyToCase } from "./tools.js";

const supportCase = defineResolver({ name: "case", resolve: ({ trigger }) => getCase(parseArtifact(trigger.artifact).id) });

export const caseMention = defineInteraction({
  name: "case.mention",
  trigger: { on: "case.replied", when: (e) => e.meta?.mentionsAgent === true },
  context: [supportCase],
  instructions: "A person tagged you on this case. Do what their newest reply asks.",
  tools: [replyToCase],
});
```

Then say what the agent should do, by example:

```yaml
# agent/intent.yaml
case.replied:
  via: POST /api/cases/{case}/replies   # how the page makes this change
  on: "case:{case}"
  cases:
    - input: "@agent tell them it ships on {day}"
      output:
        - reply_to_case: {}
          result: proposed
      try:                              # real values, to test it with
        - { case: c_1, day: Monday }
```

**4. Serve the app with Substation, and tag the agent.**

```ts
// agent/station.ts
import { Substation } from "@substation-ai/engine";
import { api } from "../server/api.js";
import * as interactions from "./interactions.js";

export const station = new Substation({ interactions: Object.values(interactions), api, intent: new URL("./intent.yaml", import.meta.url) });
```

```ts
// server.ts
import { station } from "./agent/station.js";

await station.serve({ app: import.meta.dirname }); // the folder with your index.html
```

Make it the `dev` script in `package.json`. The first time, `substation setup` asks who plays the agent: the scripted agent, or a real one with your key.

```json
"dev": "substation setup && tsx watch server.ts"
```

Check that it is wired correctly, then start it:

```bash
npx substation check
npm run dev
```

Write `@agent tell them it ships on Monday` in a reply. With no API key the scripted agent plays your case: a real suggestion from your own function, waiting for your yes, in words that are not a real model's. Add a key and the agent writes its own.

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

`npx substation eval` plays the cases in `agent/intent.yaml` on your model and says which ones went right; with `--mock` it tests the wiring, without a key. `npx substation intent` lists every input and tool in that file, for you to add cases: [notebook 4](../tutorials/4-evals-and-swaps.ipynb) shows how.

## Before other people use it

- **Say who is calling.** `new Substation({ identify: (req) => userOf(req) })` makes the signed-in person the actor of every change and approval. Return `undefined` for someone who is not signed in. Without `identify` the server trusts the browser, and listens on localhost only.
- **Everyone who is signed in sees everything the agent did.** `identify` says who someone is, not what they may see: any signed-in person can read any run and decide on any suggestion. If people in your app may not see each other's items, do not open it to them yet.
- **Pick a model.** A key in the app's `.env`, or `new Substation({ model, apiKey })`.
- **Pick a harness.** Pi by default; `harness: "claude-agent"`, `"hermes"` or `"nat"` runs the same app on another one. The Claude Agent SDK needs `npm install @anthropic-ai/claude-agent-sdk`; Hermes and the NeMo Agent Toolkit need [uv](https://docs.astral.sh/uv/).

More on each part: the [guide](guide.md). Databases, failures and what is not there yet: [Common questions](questions.md).
