# Building an app on Substation

For coding agents (and people) working in an app that uses Substation. It ships inside `@substation-ai/engine`: read it there, or print it with `npx substation guide`.

Substation connects an app's own items (tickets, documents, quotes) to an agent harness. A person changes something in the app; that can wake the agent; the agent works on the app's items through tools you define, each checked against a policy; everything lands in one log. Substation is not an agent loop and never calls a model.

## The one path

An app meets Substation in four places. There is no other entry point: no plugin to add, no server to write, no generated files.

| Where | File | What |
| --- | --- | --- |
| Server | `agent/station.ts`, `server.ts` | `export const station = new Substation({ interactions: Object.values(interactions), api, intent: new URL("./intent.yaml", import.meta.url) })`, then `await station.serve({ app: import.meta.dirname })` |
| API | `server/api.ts` | `appApi({ "GET /tickets/:id": ... })`: the routes the page calls |
| Agent | `agent/tools.ts`, `agent/interactions.ts`, `agent/intent.yaml` | `defineTool` (what it may do), `defineResolver` (what it reads), `defineInteraction` (what wakes it), and cases of input and right output (what it should do) |
| Page | `src/` | `useAgentic(ref, saves)` records people's changes; `useProposals`, `<Proposals>`, `<Questions>` show the agent's |

```ts
// agent/tools.ts
export const commentOnTicket = defineTool({
  name: "comment_on_ticket",
  description: "Add a comment to the ticket: what you did, what you found, or what you need.",
  input: z.object({ ticketId: z.string().describe("ticket.id from the context."), body: z.string().min(1) }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  policy: "auto",                       // or "propose", "deny", or a function returning { decision, reason }
  execute: ({ ticketId, body }) => addComment(ticketId, "Agent", body),
});

// agent/interactions.ts: every export is registered
const ticket = defineResolver({ name: "ticket", resolve: ({ trigger }) => getTicket(parseArtifact(trigger.artifact).id) });
export const ticketMention = defineInteraction({
  name: "ticket.mention",
  trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true },
  context: [ticket],
  instructions: "A person tagged you on this ticket. Do what the newest comment asks, then comment with what you did.",
  tools: [commentOnTicket],
});
```

```tsx
// the page: wrap the saves it already has
const agent = useAgentic(`ticket:${id}`, { commented: (body: string) => api.comment(id, body) }, { onChange: refetch });
agent.commented("@agent take this one"); // saves as before, then records ticket:<id> commented
```

An app installs two packages, plus `zod`, and `vite` and `tsx` as dev dependencies to run it. Everything for the server comes from `@substation-ai/engine` (`Substation`, `appApi`, `defineTool`, `defineResolver`, `defineInteraction`, `parseArtifact`, `mentionsAgent`, `StaleError`, `formatZodError`); everything for the page from `@substation-ai/react`. The worker and the default harness come with the engine.

## Adding something the agent can do

1. Keep each change a person can make as one function with one zod schema, in `server/`. The route validates with it; the tool's `input` extends it. People and the agent go through the same function.
2. Record the person's change: wrap the page's save in `useAgentic`, or call `station.record({ artifact, change, actor, meta })` in the API route (`station` is in the route's context).
3. A resolver for what the agent reads first. Give it the item in full, and its neighbours as a list it can open with a read tool.
4. A tool for each thing it may do, with a `policy`. Use `propose` for anything that changes what a person wrote, unless told otherwise.
5. The interaction, exported from `agent/interactions.ts`. Exporting registers it.
6. A test on a real engine: `createEngine({ interactions, storage: sqliteStorage(":memory:") })`, then `engine.record` → `engine.claim` → `engine.callTool` → `engine.approve`. To test the whole app over HTTP, `startApp` from `@substation-ai/engine/testing`.
7. Say what should happen, by example. `npx substation intent` writes `agent/intent.yaml` with every input type and its tools; add cases under each: an `input` a person writes, the `output` calls you expect (with `result: applied | proposed | refused`), a `note`, and `try` rows with values for the `{placeholders}`. The agent's instructions are written from the cases. Keep `instructions` in the interaction to who the agent is and the rules that hold for every input.
8. Add `"check": "substation check"`, `"intent": "substation intent"` and `"eval": "substation eval"` to the app's `package.json` scripts, so they run as `npm run …`. `npx substation eval --mock`, then `npx substation eval` with a model key: it plays the cases and reports what the agent did.
9. `npx substation check`. It lists every interaction with its tools and policies, and fails on what is wired wrong, each error with its fix.

## Rules

1. One way to do each thing: `defineInteraction`, `defineTool`, `defineResolver`. Do not add alternatives or wrappers.
2. Interactions list tool and resolver objects, never their names as strings.
3. Tool names are snake_case: the agent sees them as written.
4. An event is a change to an item. Reads and progress are not events. A tool that only reads has `readOnly: true`.
5. Policy is enforced by the engine. Never check permissions in the page, in the instructions or in the harness instead.
6. Errors state the fix. Errors thrown in a tool's `check` or `execute` reach the agent, so write them for the agent.
7. Edits target exact quotes, not positions. A tool whose input can go out of date gets a `check` that throws; in `execute`, throw `StaleError`.
8. The agent's own changes never wake it. Only people's changes trigger interactions.
9. Keep an event's `meta` to small scalars: an event says what changed, and the agent reads the content through a resolver. `meta.target` routes an event to the item a page watches. Split refs with `parseArtifact(ref)`, not `split(":")`.
10. Two kinds of approval, never mixed: a policy's `propose` (a proposal: the engine holds one exact change until a person accepts it), and the agent asking first (a question, built in, shown with `<Questions>`).
11. Rules your users set ("edits to §12 need approval") belong in a policy function that reads your data.
12. Policy functions are synchronous and fail closed: one that throws denies the call. One verdict covers the whole call, so say in the tool's description when the agent should split a call.

## Running it

- `tsx server.ts` in development (start it again after a change in `agent/` or `server/`); `vite build`, then `NODE_ENV=production tsx server.ts`.
- With no API key a mocked model plays the agent; it knows only scripted requests. Set one key in the app's `.env` (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DASHSCOPE_API_KEY`, `FIREWORKS_API_KEY`) for a real model, and `SUBSTATION_HARNESS` to pick the harness (`pi` by default). `claude-agent` needs `@anthropic-ai/claude-agent-sdk` installed; `hermes` and `nat` need uv.
- The server listens on localhost. Before anyone else can reach it, pass `identify` to `new Substation()` to say who is calling.

The full guide, complete example apps and the design decisions are in the repository: https://github.com/SophusRosendahl/substation
