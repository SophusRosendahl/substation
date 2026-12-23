# 4. Bring it to your own app

The ticket tracker is small on purpose. The same four changes add an agent to an app you already have, whatever its items are: orders, documents, support cases, pull requests.

> Substation is a v0 preview and its packages are not on npm yet. Until they are, build inside a clone of this repo: a folder under `examples/` is a workspace that gets the packages. `os.serve()` serves a React app built with Vite; for another server, see "The engine on its own" in the [guide](../guide.md).

## An app you already have

Say the app has support cases, a page that shows one, and an API with `GET /cases/:id` and `POST /cases/:id/replies`.

**1. Serve the app with substation.** Write your routes as an `appApi` (or move them into one), and start the server with it:

```ts
// server/api.ts
export const api = appApi({
  "GET /cases/:id": ({ params }) => getCase(params.id!),
  "POST /cases/:id/replies": async ({ params, body }) => addReply(params.id!, user.name, (await body(replyInput)).body),
});

// server.ts
const os = new AgentOS({ api });
await os.serve({ app: import.meta.dirname });
```

**2. Wrap the page's saves.** Name each by what happens to the item:

```tsx
const actions = useAgentic(`case:${id}`, { replied: (body: string) => api.reply(id, body) }, { onChange: refetch });
```

**3. Tag the agent.** Run the app and write `@agent` in a reply. You have not told the agent anything yet, and it still answers: Substation sets up a *starter* for `case.replied`, which reads the case through your `GET /cases/:id` and says what it found. This is the moment to check that the page, the API and the agent are connected.

**4. Give it tools, then its own instructions.** A tool wraps a function you already have:

```ts
const replyToCase = defineAction({
  name: "reply_to_case",
  description: "Reply to the customer on this case.",
  input: z.object({ caseId: z.string(), body: z.string().min(1) }),
  target: ({ caseId }) => `case:${caseId}`,
  policy: "propose", // a person approves what goes to a customer
  execute: ({ caseId, body }) => addReply(caseId, "Agent", body),
});

const os = new AgentOS({ api, tools: [replyToCase] });
```

The starter offers every tool you pass. When you know what the agent should do, replace the starter with your own interaction (`defineInteraction`, as in [story 1](01-tag-the-agent.md)) and pass it as `interactions`.

That is the whole integration: your data and your functions stay where they are, and the agent goes through them.

## A new app

Copy the ticket tracker and change it:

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

`npm run check` tells you whether the agent's side is wired correctly, with the fix for anything that is not. To build with a coding agent, point it at [`AGENTS.md`](../../AGENTS.md).

## Before other people use it

- **Say who is calling.** `new AgentOS({ identify: (req) => userOf(req) })` makes the signed-in person the actor of every change and approval. Without it the server trusts the browser, and listens on localhost only.
- **Pick a model.** A key in the app's `.env`, or `new AgentOS({ model, apiKey })`.
- **Pick a harness.** Pi by default; `harness: "claude-agent"`, `"hermes"` or `"nat"` runs the same app on another one.

More on each part: the [guide](../guide.md).
