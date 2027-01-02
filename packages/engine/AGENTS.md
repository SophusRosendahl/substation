# Building an app on Substation

For coding agents (and people) working in an app that uses Substation. It ships inside `@substation-ai/engine`: read it there, or print it with `npx substation guide`.

Substation connects an app's own items (tickets, documents, quotes) to an agent harness. A person changes something in the app; that can wake the agent; the agent works on the app's items through tools you define, each checked against a policy; everything lands in one log. Substation is not an agent loop and never calls a model.

## The one path

An app meets Substation in four places. There is no other entry point: no plugin to add, no generated files. An app that already has an Express server keeps it: see [You already have a server](#you-already-have-a-server).

| Where | File | What |
| --- | --- | --- |
| Server | `agent/station.ts`, `server.ts` | `export const station = new Substation({ interactions: Object.values(interactions), api, intent: new URL("./intent.yaml", import.meta.url) })`, then `await station.serve({ app: import.meta.dirname })` |
| API | `server/api.ts` | The routes the page calls: your existing Express app, or `appApi({ "GET /tickets/:id": ... })` in a new one |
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

export const updateTicket = defineTool({
  name: "update_ticket",
  description: "Suggest a new status for the ticket. A person accepts it first.",
  input: z.object({ ticketId: z.string().describe("ticket.id from the context."), status: z.enum(["active", "done"]), rationale: z.string() }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  policy: "propose",                    // execute runs only after a person accepts
  check: ({ ticketId, status }) => {    // optional, the same input as execute: runs before the proposal is made, and again on accept
    if (getTicket(ticketId).status === status) throw new Error(`The ticket is already ${status}. Say so in a comment instead.`);
  },
  execute: ({ ticketId, status }) => changeTicket(ticketId, { status }),
});

// agent/interactions.ts: every export is registered
const ticket = defineResolver({ name: "ticket", resolve: ({ trigger }) => getTicket(parseArtifact(trigger.artifact).id) });
export const ticketMention = defineInteraction({
  name: "ticket.mention",
  trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true },
  context: [ticket],
  instructions: "A person tagged you on this ticket. Do what the newest comment asks, then comment with what you did.",
  tools: [commentOnTicket, updateTicket],
});
```

```tsx
// src/main.tsx: the provider goes around the page once, and says who is using it
import { AgentStatus, Proposals, SubstationBrowserClient, SubstationProvider, useAgentic } from "@substation-ai/react";
import "@substation-ai/react/styles.css";

const client = new SubstationBrowserClient({ user: { kind: "human", id: "u_sam", name: "Sam" } });
createRoot(document.getElementById("root")!).render(<SubstationProvider client={client}><App /></SubstationProvider>);

// where one item is shown: wrap the saves the page already has
function Ticket({ ticket, refetch }: { ticket: Ticket; refetch: () => void }) {
  const ref = `ticket:${ticket.id}` as const;
  const agent = useAgentic(ref, { commented: (body: string) => api.comment(ticket.id, body) }, { onChange: refetch });
  return (
    <>
      {/* saves as before, then records "ticket.commented": the name you give the save is the change a trigger is on.
          Any string argument (or string field of an object argument) with @agent in it sets meta.mentionsAgent. */}
      <CommentForm onSubmit={(text) => agent.commented(text)} />
      {agent.error && <p role="alert">{agent.error.message}</p>}
      <AgentStatus about={ref} />          {/* what the agent is doing, its summary, and its questions */}
      <Proposals target={ref} tool="update_ticket" render={(call) => {
        const change = call.input as { status: string; rationale: string }; // the tool's input
        return <p>Status: {change.status}. {change.rationale}</p>;
      }} />                                {/* with Accept and Reject */}
    </>
  );
}
```

## You already have a server

Pass your Express (or Connect) app as `api`. Substation serves the page, your routes and the agent on one port, in development and in production; your routes do not change.

```ts
// server/app.ts: your server, exported, without its app.listen(...)
export const app = express();

// agent/station.ts
import { app } from "../server/app.js";
import * as interactions from "./interactions.js";
export const station = new Substation({ interactions: Object.values(interactions), api: app, intent: new URL("./intent.yaml", import.meta.url) });

// server.ts, next to index.html: this starts everything
import { station } from "./agent/station.js";
await station.serve({ app: import.meta.dirname, port: Number(process.env.PORT) || 5173 });
```

- There is one port now, the one given to `serve`: `server.port` in `vite.config.ts` is ignored, and the port your server listened on is gone. Remove the whole `server: { port, proxy }` part there.
- There is one command now: `"dev": "substation setup && tsx watch server.ts"`, instead of starting the server and Vite side by side.
- Move a catch-all route (`app.get("*")`, `express.static` of the build) out of the app: Substation serves the pages.
- The tools run in this process, so they can call the same functions your routes call, also when the data is in memory.
- An API that is not Express, or not JavaScript: leave `api` out and keep Vite's proxy to it, and let the tools and resolvers call it with `fetch`. In production, put both behind your own reverse proxy.

An app installs two packages, plus `zod`, and `vite` and `tsx` as dev dependencies to run it. Everything for the server comes from `@substation-ai/engine` (`Substation`, `appApi`, `defineTool`, `defineResolver`, `defineInteraction`, `parseArtifact`, `mentionsAgent`, `StaleError`, `formatZodError`); everything for the page from `@substation-ai/react` (its README lists the components: templates such as `CommentPane` and `Proposals`, to use before writing your own). The worker and the default harness come with the engine.

## Adding something the agent can do

1. Keep each change a person can make as one function, in `server/`. People and the agent go through the same function. In a new app, give it one zod schema: the route validates with it, and the tool's `input` extends it.
2. Record the person's change, in one place: wrap the page's save in `useAgentic`, or call `station.record({ artifact, change, actor, meta })` on the server after the save, for changes that do not come from the page. Not both, or it is recorded twice. In an `appApi` route `station` is in the context; in an Express route, import it from `agent/station.ts` and use it inside the handler.
3. A resolver for what the agent reads first. Give it the item in full, and its neighbours as a list it can open with a read tool.
4. A tool for each thing it may do, with a `policy`. A `rationale` string in the `input` is a good place for why, for the person who decides. Use `propose` for anything that changes what a person wrote, unless told otherwise.
5. The interaction, exported from `agent/interactions.ts`. Exporting registers it.
6. A test on a real engine, playing the agent yourself: [A test](#a-test). To test the whole app over HTTP, `startApp` from `@substation-ai/engine/testing`.
7. Say what should happen, by example. `npx substation intent` writes `agent/intent.yaml` with every input type and its tools; add cases under each: an `input` a person writes, the `output` calls you expect (with `result: applied | proposed | refused`), a `note`, and `try` rows with values for the `{placeholders}`. The agent's instructions are written from the cases. Keep `instructions` in the interaction to who the agent is and the rules that hold for every input. A finished entry:

   ```yaml
   ticket.commented:
     via: POST /api/tickets/{ticket}/comments      # the request the page makes; the body is { body: "{input}" } unless you say otherwise
     on: "ticket:{ticket}"
     cases:
       - input: "@agent mark this as {status}"
         output:
           - update_ticket: { ticketId: "{ticket}", status: "{status}" }
             result: proposed
           - comment_on_ticket: { ticketId: "{ticket}" }     # only the arguments that matter
         note: Say in the comment that it waits for a person.
         try:                                                # each row is one run, and fills via, on, input and output
           - { ticket: t_1, status: done }
   ```
8. Add `"check": "substation check"`, `"intent": "substation intent"` and `"eval": "substation eval"` to the app's `package.json` scripts, so they run as `npm run …`. `npx substation eval --mock` plays the cases with the scripted agent: it proves the wiring (the routes, the tools, the policies), not the agent. `npx substation eval`, with a model key, plays them on the real one. Each case starts the app fresh on a port of its own (`PORT`), so do not fix the port in `server.ts` without reading it: `port: Number(process.env.PORT) || 5173`.
9. `npx substation check`. It lists every interaction with its tools and policies, and fails on what is wired wrong, each error with its fix.

### A test

```ts
const engine = createEngine({ interactions: Object.values(interactions), storage: sqliteStorage(":memory:"), claimWaitMs: 50 });
const sam = { kind: "human", id: "u_sam", name: "Sam" } as const;

await engine.record({ artifact: "ticket:t_1", change: "commented", actor: sam, meta: { mentionsAgent: true } });
const claimed = await engine.claim({ harness: "test" });        // null when nothing woke the agent
const result = await engine.callTool(claimed!.run.id, "update_ticket", { idempotencyKey: "1", input: { ticketId: "t_1", status: "done" } });
result.status;                                                  // "executed", "proposed", "denied" or "error"
const [proposal] = await engine.proposals("ticket:t_1");
await engine.approve(proposal!.id, sam);                        // or reject: only now does execute run
```

To try the running app over HTTP, as the page does: save the comment with your own route, then

```bash
S=http://localhost:5173/substation; J='content-type: application/json'
curl -X POST $S/events -H "$J" -d '{"artifact":"ticket:t_1","change":"commented","actor":{"kind":"human","id":"u_sam"},"meta":{"mentionsAgent":true}}'
curl "$S/runs?target=ticket:t_1"            # what the agent did; one run in detail: $S/runs/<id>
curl "$S/proposals?target=ticket:t_1"       # what waits for a person
curl -X POST $S/proposals/<id>/approve -H "$J" -d '{"by":{"kind":"human","id":"u_sam"}}'      # or /reject
```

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

- `substation setup && tsx watch server.ts` in development (`setup` asks once, in a terminal, who plays the agent: the scripted agent or a real one with its key); `vite build`, then `NODE_ENV=production tsx server.ts`.
- With no API key a scripted agent takes its place. It plays the cases in `agent/intent.yaml` with your tools, so write one case first and use its `input` in the app: the calls, proposals and refusals are real, the words are not. To anything else it answers which cases it knows. Set one key in the app's `.env` (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DASHSCOPE_API_KEY`, `FIREWORKS_API_KEY`) for a real model, and `SUBSTATION_HARNESS` to pick the harness (`pi` by default). `claude-agent` needs `@anthropic-ai/claude-agent-sdk` installed; `hermes` and `nat` need uv.
- The event log is in `data/`: add `data/` and `.env` to `.gitignore`, and `agent` and `server.ts` to `include` in `tsconfig.json`. The log stays when an app that keeps its data in memory restarts; delete `data/` to start over.
- The server listens on localhost. Before anyone else can reach it, pass `identify` to `new Substation()` to say who is calling: the signed-in person, or undefined. The worker is let in by itself. Any signed-in person can read every run and decide on every proposal, so do not open the app to people who may not see each other's items.

The full guide, complete example apps and the design decisions are in the repository: https://github.com/SophusRosendahl/substation
