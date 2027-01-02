# Guide

The reference for building an app on Substation. New here? Start with [your own app](your-own-app.md) or a [tutorial](../tutorials/README.md), and come back when you need the details.

An app meets Substation in four places, and this guide takes them in order:

| Where | What you write | With |
| --- | --- | --- |
| [The server](#the-server) | One object that keeps the log, runs the agent and serves the app | `new Substation({ interactions, api, intent })`, `station.serve()` |
| [The page](#connecting-an-item-in-react) | Which changes the agent should hear about | `useAgentic(ref, saves)` |
| [The agent](#adding-an-interaction) | What wakes it, what it reads, and what it may do | `defineInteraction`, `defineResolver`, `defineTool` |
| [The intent file](#intent-what-the-agent-should-do-by-example) | What it should do, by example. Also its evals | `agent/intent.yaml` |

Some words you will meet:

- **Artifact**: one item in your app, written as `type:id`, such as `ticket:t_1`.
- **Event**: a change to an artifact, such as `ticket.commented`.
- **Run**: one piece of work by the agent, started by an event.
- **Policy**: whether a tool call is applied, waits for a person, or is refused.
- **Harness**: the program that runs the agent, such as Pi or the Claude Agent SDK.

## The server

An app installs `@substation-ai/engine` for the server, `@substation-ai/react` for the page, and `zod`. It needs `vite` and `tsx` to run. The default harness, Pi, comes with the engine.

```ts
// agent/station.ts
import { Substation } from "@substation-ai/engine";
import { api } from "../server/api.js";
import * as interactions from "./interactions.js";

export const station = new Substation({
  interactions: Object.values(interactions),          // what wakes the agent, what it reads and may do
  api,                                                // your routes, or your Express app
  intent: new URL("./intent.yaml", import.meta.url),  // what the agent should do, by example
});
```

```ts
// server.ts
import { station } from "./agent/station.js";

await station.serve({ app: import.meta.dirname }); // the page, your API, Substation and the agent, on one port
```

`new Substation()` also takes:

| Option | What it is | Without it |
| --- | --- | --- |
| `harness` | `"pi"`, `"claude-agent"`, `"hermes"` or `"nat"` | `SUBSTATION_HARNESS`, else Pi |
| `model` | `"provider/model-id"`, or `"mock"` for the scripted agent | `SUBSTATION_MODEL`, else the first API key in the app's `.env`, else the scripted agent |
| `apiKey` | The model's key. It is never in the log or the page | The key in `.env` |
| `data` | The folder for the event log | `data/` |
| `identify` | Who is calling: see [Beyond localhost](#beyond-localhost) | Every request is trusted |

`station.serve()` takes `app` (your app's folder; leave it out for no front end), `port` (default 5173), `host` and `hint`, a line printed when the app is ready.

**In development**, use `"dev": "substation setup && tsx watch server.ts"`. Vite updates the page as you edit, and a change in `agent/` or `server/` restarts the server. Your `vite.config.ts` needs no Substation plugin. **In production**, run `vite build`, then `NODE_ENV=production tsx server.ts`.

**To read what the agent did** from server code: `station.runs("ticket:t_1")` lists its runs, `station.run(id)` gives one with its prompt and tool calls, `station.events("ticket:t_1")` reads the log, and `await station.waitForAgent("ticket:t_1")` waits until it is done.

### Which models run on which harness

You pick both with a setting, but not every pair works:

| Models from | `pi` | `claude-agent` | `hermes`, `nat` |
| --- | --- | --- | --- |
| Anthropic (`anthropic/…`) | Yes | Yes | No |
| OpenAI (`openai/…`) | Yes | No | Yes |
| Google (`google/…`) | Yes | No | No |
| Alibaba (`alibaba/…`) | Yes | Yes | Yes |
| Fireworks (`fireworks/…`) | Yes | Yes | Yes |
| The scripted agent (`mock`) | Yes | Yes | Yes |

A pair that does not work stops with the models that do. To compare all four harnesses on one model, use one from Alibaba or Fireworks. `claude-agent` needs `npm install @anthropic-ai/claude-agent-sdk`; `hermes` and `nat` are Python and need [uv](https://docs.astral.sh/uv/).

### Routes without Express

Have an Express app? Pass it as `api`, without its `listen()`. For a new app, `appApi` is a short way to write routes:

```ts
// server/api.ts
import { appApi, HttpError } from "@substation-ai/engine";

export const api = appApi({
  "GET /notes/:id": ({ params }) => {
    const note = notes.get(params.id!);
    if (!note) throw new HttpError(`No note ${params.id}.`, 404);
    return note;
  },
  "POST /notes": async ({ body }) => notes.create(await body(noteInput)), // noteInput: a zod schema
});
```

- Routes live under `/api`. `appApi(routes, { prefix })` changes that.
- What a route returns is sent as JSON. To send something else, such as a PDF, write to `res` and return nothing.
- `body(schema)` checks the JSON body. A wrong one answers 400 and says which fields to send.
- A request with a body needs `Content-Type: application/json`, so another site cannot post a form here.

## Connecting an item in React

One hook per item. Give it the item's artifact ref and the app's own save functions, by change name, and call what it returns instead:

```tsx
const agent = useAgentic(`ticket:${id}`, { commented: (body: string) => api.comment(id, body) }, { onChange: () => refetch() });
return <TicketView ticket={ticket} onComment={agent.commented} working={agent.active} />;
```

- Each call saves as before, then records the change: `ticket:t_1` + `commented` is the trigger `ticket.commented`. A text argument that tags @agent sets `meta.mentionsAgent`; a result with a string `id` becomes the event's `ref`.
- The change is recorded after the save succeeded, and only once: if the connection drops, the browser tries again. If Substation refuses the change, `agent.error` says why.
- `onChange` runs when anyone changes the item, the agent included, so the page can refetch it.
- `agent.run`, `agent.active`, `agent.suggestions` (pending proposals) and `agent.questions` show the agent's activity; or use the ready-made components (`AgentStatus`, `Proposals`, `Questions`): see [Templates](templates.md).

### A change that does not come from the page

Record it on the server, after you saved it. Not in both places, or it is recorded twice:

```ts
await station.record({ artifact: `order:${order.id}`, change: "placed", actor: user, meta: { mentionsAgent: mentionsAgent(note) } });
```

`station` is in the context of an `appApi` route; in an Express route, import it from `agent/station.ts`. `mentionsAgent(text)` is the rule for what counts as tagging the agent, the same on the server and in the page. Add `meta.target` when a page that shows another artifact should hear about it, such as the customer an order belongs to.

### Setting up the page

Wrap the app once. `user` says who is using the page; without users yet, leave the provider out and the person is "You".

```tsx
import "@substation-ai/react/styles.css";

<SubstationProvider client={new SubstationBrowserClient({ user })} onNavigate={({ artifact }) => navigate(pathOf(artifact))}>
```

`onNavigate` is for links in the agent's components: take the reader to that artifact's page. The page then scrolls to the suggestion, or to the element you marked `data-substation-artifact="thread:…"`.

To show the agent's work, use the [components](templates.md#for-the-page), or draw your own with the hooks:

```tsx
const { proposals, approve, reject } = useProposals(`doc:${docId}`);
const { pending, answer } = useApprovals(`comment:${commentId}`);
const { effects } = useRunEffects(runId);
// approve(p.id), reject(p.id); answer(q.id, { choice }) or answer(q.id, { text })
```

Without React, use `SubstationBrowserClient` from `@substation-ai/react/client`, or the [HTTP routes](harnesses.md#routes).

## Adding an interaction

An interaction says what wakes the agent, what it reads and what it may do. `examples/tickets` is the shortest complete example: its `agent/interactions.ts` has two. Working with documents, comment threads or work in steps? A [kit](templates.md#for-the-agent) has most of this ready.

**1. One function per change.** Keep each change a person can make as one function, in `server/`. Your route calls it, and so does the agent's tool, so people and the agent follow the same rules.

**2. The person's change, recorded.** With `useAgentic` in the page, or `station.record` on the server: see [above](#connecting-an-item-in-react).

**3. A resolver: what the agent reads first.** `defineResolver({ name, resolve })`, next to the interaction in `agent/interactions.ts`. Fetch what the agent needs from the trigger (`parseArtifact(trigger.artifact).id`).

- Its `name` is the key in the context and the heading of its section in the prompt.
- Give the agent the item in full and its neighbours as a list it can open with a read tool. `render` sets how the result reads; `maxChars` is its budget (default 12 000).
- A resolver that several interactions list gets each one's trigger: check the artifact type.
- When the interaction groups events, a run can have several `inputs`: cover each.

**4. A tool: what the agent may do.** `defineTool` in `agent/tools.ts`.

- `input`: a zod schema of JSON types, with `.describe()` saying where each value comes from in the context.
- `target`: the artifact it changes (`order:<id>`). `within`: the artifact that one belongs to, when a page watches that instead, so the agent's change reaches the page like a person's.
- `label`: a function from the input to how the call reads in the UI ("New task: Call the supplier"). Without one it reads as the tool and its target.
- `policy`: `"auto"`, `"propose"`, `"deny"`, or a function (see [Policies and approvals](#policies-and-approvals)). Use `propose` for anything that changes what a person wrote, unless told otherwise.
- `check`: throws when the input is out of date. It runs before the call and again on approval.
- `execute`: runs only when the call is applied or approved. Call the function from step 1.
- `readOnly: true` for a tool that only reads: the call is recorded, and no event is logged.

**5. The interaction: what wakes the agent.** In `agent/interactions.ts`; exporting it registers it.

```ts
export const orderPlaced = defineInteraction({
  name: "order.placed_mention",
  trigger: { on: "order.placed", when: (e) => e.meta?.mentionsAgent === true },
  context: [order],
  instructions,
  tools: [holdOrder],
});
```

- Names are unique. `context` and `tools` take the objects, never their names as strings.
- Add `group: (e) => <artifact ref>` to the trigger when events about the same thing should be handled together, one run at a time (a comment's thread).
- Instructions route by intent first ("a question: answer it; a change: …"). When you add an intent, check the tools' descriptions for "always" or "never" rules it would break.

**6. A test, on a real engine.** In the app's `test/` folder, like `examples/tickets/test/tickets.test.ts`: `createEngine` on `sqliteStorage(":memory:")`, then `engine.record` → `engine.claim` → `engine.callTool` → `engine.approve`, and `engine.close()` in `after()`.

**7. Try it without a key.** The scripted agent plays the cases of `agent/intent.yaml` with your tools, so a new case is all it needs.

**8. `npx substation check`.** It lists every interaction with its tools and policies. It fails on one Substation does not run, and on evals that no longer fit the app.

## Intent: what the agent should do, by example

The engine writes the generic parts of the agent's prompt: the tools, what each tool's policy may do, how to ask a question. What it cannot know is what your app wants. You say that once, in `agent/intent.yaml`, as cases: for each kind of input the app records, a specific input and the right output.

```bash
npx substation intent   # writes agent/intent.yaml: every input type, with the tools allowed for it and their arguments
```

```yaml
ticket.commented:                                 # an input type (generated)
  via: POST /api/tickets/{ticket}/comments        # how the page makes this change
  on: "ticket:{ticket}"                           # the artifact it is recorded on
  allowed:                                        # generated: what may go in output
    update_ticket: { status: active | done (optional), owner: Sam | Alex | Agent (optional), ticketId: string }
    comment_on_ticket: { ticketId: string, body: string }
  cases:
    - input: "@agent give this to {person}"
      output:
        - update_ticket: { ticketId: "{ticket}", owner: "{person}" }
          result: refused
      note: Only people hand out work. Leave the ticket as it is and say so in one short sentence.
      try:
        - { ticket: t_2, person: Sam }
```

- **`output`** lists the calls you expect, in order, with the arguments that matter (others are not checked, also inside lists and objects; `{any}` accepts anything, also as part of a text: `"{any}Lena{any}"`). `result` is `applied` (the default), `proposed` or `refused`. `- ask` is a question to the person.
- **`{placeholders}`** stand for the same value in the input and the output.
- **`try`** gives values for the placeholders. Each row is one run of the eval.
- **`via`** sends the input as `{ body: "{input}" }`. For another body, write it after the path, as you write a call: `POST /api/quotes: { request: "{input}" }`.
- **`given`** lists requests that come before the input, for a case that starts further along, and such a case has its own `via` and `on`. `{id}` is the `id` in the app's first answer. One the app cannot take yet (409) is made again until it can. See [`examples/quotes`](../examples/quotes/agent/intent.yaml).
- `substation intent` refreshes `allowed` when your tools change. It never changes `via`, `on` or your cases.

`agent/station.ts` passes the file to Substation as `intent`; without it the agent never sees the cases. The file is then read twice:

- **The prompt.** The cases of the input type that woke the agent are added to the interaction's instructions, as written, if the interaction has the tools they call: the agent sees `{person}`, never the values under `try`. Keep the interaction's own `instructions` to who the agent is and the rules that hold for every input.
- **The eval.** `npx substation eval` plays every row of `try` on the model the app uses: it starts the app fresh, makes the change through `via` (and records it, if your server does not), and compares the agent's calls with `output`. Two checks come for free on every row: the run does not fail, and after a refusal the agent does not make that change another way. `--mock` plays them with the scripted agent, to see that the file is wired before you spend on a key. It exits 1 when a row fails, and prints the rows as JSON.

`substation check` checks the file too: a case that names a tool or an argument the input type does not have, a result the tool's policy can never give, or a placeholder without a value is an error, each with its fix. So is a change renamed in a component: it names the cases that test the old one.

The policy stays in code. The file says what should happen; the policy is what makes it so, whatever the model does.

## Policies and approvals

There are two kinds, and they never mix.

**Proposals: a human approves a tool's effect.** A tool with `policy: "propose"`, or a policy function that returns it, stores a proposal instead of executing; the agent does not wait. Policy functions let the app's users set the rules:

```ts
export const setNoteTitle = defineTool({
  name: "set_note_title",
  description: "Set a note's title. The user's rules decide whether it is applied, proposed for approval or refused; the result says which.",
  input: z.object({ noteId: z.string(), title: z.string().min(1) }),
  target: ({ noteId }) => `note:${noteId}`,
  policy: ({ noteId }) => {
    const rule = rules.forNote(noteId); // app data: what the user decided for this note
    if (rule) return { decision: rule.decision, reason: `Rule "${rule.name}".` };
    return { decision: "propose", reason: "No rule covers this note." }; // the app's default
  },
  check: ({ noteId }) => {
    if (!notes.get(noteId)) throw new Error(`No note ${noteId}. Use note.id from the context.`);
  },
  execute: ({ noteId, title }) => notes.setTitle(noteId, title),
});
```

- The user's rules override the app's defaults; the default goes where no rule applies.
- A policy function must be synchronous. It fails closed: if it throws or returns no decision, the call is denied.
- It runs on every call and again on approval, with `ctx.approvedBy` set. A rule changed in between applies: a deny then blocks the approval.
- One verdict covers the whole call. If parts of one input can get different outcomes, say in the description that the agent should send them in separate calls.
- Tool specs show the tool's policy as `dynamic`. The verdict's `reason` is returned with the result, so the agent can say why (and the UI, through `useToolCall`, for calls applied directly).
- A top-level `rationale: string` in the input is stored as the proposal's `rationale`.

**Approval requests: the agent asks first.** "Rewrite §7 or just flag it?" The engine stores the request (`approval:<id>`), shows it at its `target` (by default the artifact the run is about) and records the answer; the harness pauses and resumes ([harnesses](harnesses.md)). A run has at most one open question at a time.

Use a policy for what must never happen without a person. Use instructions for when the agent should check with someone.

## Beyond localhost

Without `identify`, Substation trusts every request. That is fine on your own machine, which is where `station.serve()` listens unless you set `host` (or `HOST`). Before anyone else can reach the server, say who is calling:

```ts
new Substation({ interactions, api, intent, identify: (req) => sessionUser(req) }); // from your session cookie, or undefined
```

Now a request from someone who is not signed in gets a 401, only people can approve, reject and answer, and the log has the signed-in person, whatever the browser says.

**`identify` says who someone is, not what they may see.** Anyone signed in can read every run, its prompt included, and decide on every proposal. A policy function can refuse an approval (`approvedBy` in its context), but nothing limits reading yet. If people in your app may not see each other's items, do not open it to them yet.

The agent's worker that `station.serve()` starts is let in by itself. To run workers elsewhere, set `SUBSTATION_WORKER=off` on the server, the same `SUBSTATION_TOKEN` on both sides, and start them with `SUBSTATION_URL=http://<host>:<port>/substation npx substation-worker`.

## Keeping your own server

An Express or Connect app is passed as `api`. For a server that cannot use `station.serve()`, see [Keeping your own server](own-server.md).
