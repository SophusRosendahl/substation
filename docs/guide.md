# Guide

How to build an app on Substation: the server, the page, the agent's tools and what wakes it, approvals, and running beyond your own machine. For a first look, read a [story](tutorials/README.md) instead; for the harness side, [harnesses.md](harnesses.md).

An app meets Substation in four places:

| Where | What you write | With |
| --- | --- | --- |
| The server | One object that keeps the log, runs the agent and serves the app | `new AgentOS({ interactions, api })`, `os.serve()` |
| The page | Which saves the agent should hear about | `useAgentic(ref, saves)` |
| The tools | What the agent may do, each with a policy | `defineAction` |
| The interaction | What wakes the agent, what it reads, what it is told | `defineInteraction`, `defineResolver` |

## AgentOS: one object for your app

`new AgentOS()` is where an app starts. It keeps the event log, runs the agent on the harness and model you pick, and serves your app with Substation connected. The notebook (`demos/build-an-agentic-app.ipynb`) builds an app on it from scratch; in an app, the same lines go in its server.

```ts
import { AgentOS } from "@substation/engine";

const os = new AgentOS({
  harness: "pi",                           // "pi" (default), "claude-agent", "hermes" or "nat"
  model: "anthropic/claude-sonnet-4-6",    // "provider/model-id", or "mock" (the default): a scripted stand-in
  apiKey: process.env.ANTHROPIC_API_KEY,   // to the worker only; never in the log or the page
  api,                                     // your appApi: served, and what starters read items through
  data: "data",                            // the event log, data/substation.db
});
await os.serve({ app: ".", port: 5173 });  // Vite (your vite.config.ts), your API, the engine under /substation, and the worker
os.tools(updateTicket, commentOnTicket);   // tools every starter offers
os.add(ticketMention);                     // your own interactions
```

- **Live changes.** `add()` and `tools()` build a new engine on the same log at once. The browser and the worker reconnect to it, so a notebook cell or a reload of your server changes what the agent does without losing anything.
- **Reading runs.** `os.record(event)` records a person's change from server code. `os.runs("ticket:t_1")` lists the agent's runs, and `os.run(id)` returns one with its detail (`detail[0]` is the prompt: `system` and `user`). `await os.waitForAgent("ticket:t_1")` waits until it is done. In a notebook, `os`, a run and `os.view()` show themselves.
- **Errors state the fix.** An unknown harness, a model without its provider, or a key with no model throws with what to pass instead.

AgentOS is the one way to start an app. A server that cannot use `os.serve()` mounts the engine itself: see [Keeping your own server](#keeping-your-own-server).

## The app's API and its server

An app's own API is a set of routes. Each route gets `os`, the AgentOS serving the API, to record the person's change once it is saved:

```ts
// server/api.ts
import { appApi, HttpError } from "@substation/engine";

export const api = appApi({
  "GET /notes/:id": ({ params }) => notes.get(params.id!) ?? fail(`No note ${params.id}.`, 404),
  "POST /notes": async ({ body, os }) => {
    const note = notes.create(await body(noteInput));
    await os.record({ artifact: `note:${note.id}`, change: "created", actor: user, meta: { mentionsAgent: mentionsAgent(note.text) } });
    return note;
  },
  "POST /comments": async ({ body, os }) => comments.post(os, await body(commentInput), user), // a kit's door records it
});
const fail = (message: string, status: number): never => { throw new HttpError(message, status); };
```

`body(schema)` reads the JSON body and validates it with zod; a failure answers 400 with the issues and the fields to send. What a route returns is sent as JSON; an error with a numeric `status` answers with it; anything else is a 500 with the message. POST needs `Content-Type: application/json` (so another site cannot post a form here), and so does any route that reads a body. A route that sends something else (a PDF) writes to `res` and returns nothing. Routes live under `/api` (`appApi(routes, { prefix })` changes it), and an unknown route answers 404 with the list. `api.request(method, path, body)` calls a route in process (starters read items this way).

The app's OS and its server are two short files, the same in every example:

```ts
// agent/os.ts
import { AgentOS } from "@substation/engine";
import { api } from "../server/api.js";
import * as interactions from "./interactions.js";

export const os = new AgentOS({ interactions: Object.values(interactions), api });
```

```ts
// server.ts
import { os } from "./agent/os.js";

await os.serve({ app: import.meta.dirname });
```

`tsx watch server.ts` in development: Vite serves the pages (with the app's `vite.config.ts`, which needs no Substation plugin), and the server restarts when a server file changes. `NODE_ENV=production tsx server.ts` after `vite build`: the build in `dist` instead. Either way the API, the engine under `/substation` and the worker come with it, on `PORT` (default 5173). The worker is `@substation/client/worker`: the harness in `SUBSTATION_HARNESS` (default Pi), the model in `SUBSTATION_MODEL` or the first provider key in the environment or the app's `.env`, else the mocked model. To run workers elsewhere, set `SUBSTATION_WORKER=off` and start them with `SUBSTATION_URL=http://<host>:<port>/substation substation-worker`.

`os.serve()` listens on localhost unless you pass `host` (or set `HOST`); before anyone else can reach the server, give `new AgentOS({ identify })` who is calling (see [Beyond localhost](#beyond-localhost)).

## Connecting an item in React

One hook per item. Give it the item's artifact ref and the app's own save functions, by change name, and call what it returns instead:

```tsx
const agent = useAgentic(`ticket:${id}`, { commented: (body: string) => api.comment(id, body) }, { onChange: () => refetch() });
return <TicketView ticket={ticket} onComment={agent.commented} working={agent.active} />;
```

- Each call saves as before, then records the change: `ticket:t_1` + `commented` is the trigger `ticket.commented`. A text argument that tags @agent sets `meta.mentionsAgent`; a result with a string `id` becomes the event's `ref`.
- The change is recorded from the browser after the save succeeded. It waits in an outbox (localStorage) until the engine has it, and a failed send is retried on reconnect and after a reload with the same idempotency key, so it is recorded once. A change the engine refuses is dropped, and `agent.error` says why.
- `onChange` runs when anyone changes the item, the agent included, so the page can refetch it.
- `agent.run`, `agent.active`, `agent.suggestions` (pending proposals) and `agent.questions` show the agent's activity; or use the components (`AgentStatus`, `Proposals`, `Questions`).

The engine sets the signed-in person as the actor when the OS has `identify` (see [Beyond localhost](#beyond-localhost)); without it, it trusts the browser, which is fine on localhost only. Server code records the same event with `os.record()` (`ctx.os` in an API route).

## The starter

React marks what wakes the agent (`useAgentic`). The server marks what it reads and what it can do. You don't have to write the part that ties them together to see something work: the first time a person tags @agent on a kind of change no interaction handles, say `ticket.commented`, AgentOS sets up a starter for it, in memory, and starts the agent on that change.

- The agent reads the item through your API's `GET /tickets/:id`, when that route exists. Without one, the run fails with a message that says which route to add.
- It may use every tool you gave `os.tools()`.
- The starter lasts while the server runs, in development only: with `NODE_ENV=production` only the interactions you gave run, unless you pass `starters: true`. When you know what the agent should do, write the interaction yourself (`defineInteraction`, in `agent/interactions.ts`) and pass it to `new AgentOS({ interactions })`: one on the same change replaces the starter. `examples/tickets/agent/interactions.ts` is a complete one in 25 lines; the next section is how to write yours.

## Adding an interaction

The quickest start is in the page: connect the item with `useAgentic`, run the app and tag @agent on it. The starter answers. Then write the interaction yourself. `examples/tickets` is the shortest complete example of every step below.

**1. The data and its changes.** Keep each change a person can make as one function with one zod schema, in `server/` (`changeTicket` and `ticketChange` in `examples/tickets/server/tickets.ts`). The route validates with the schema; the agent's tool will extend it. People and the agent then go through the same door.

**2. The person's change, recorded.** In React, `useAgentic` records it after the save. From server code, record it with the route's `os`:

```ts
await os.record({ artifact: `order:${order.id}`, change: "placed", actor: user, meta: { mentionsAgent: mentionsAgent(note), target: `customer:${order.customerId}` } });
```

`meta.mentionsAgent` is what a trigger filters on (`mentionsAgent` from `@substation/core` is the rule the UI uses too). `meta.target` routes the event to a page that watches another artifact.

**3. A resolver: what the agent reads first.** `defineResolver({ name, resolve })`, next to the interaction in `agent/interactions.ts`. Fetch what the agent needs from the trigger (`parseArtifact(trigger.artifact).id`).

- Its `name` is the key in the context and the heading of its section in the prompt.
- Give the agent the item in full and its neighbours as a list it can open with a read tool. `render` sets how the result reads; `maxChars` is its budget (default 12 000).
- A resolver that several interactions list gets each one's trigger: check the artifact type.
- When the interaction groups events, a run can have several `inputs`: cover each.

**4. A tool: what the agent may do.** `defineAction` in `agent/tools.ts`.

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
  actions: [holdOrder],
});
```

- Names are unique. `context` and `actions` take the objects, never their names as strings.
- Add `group: (e) => <artifact ref>` to the trigger when events about the same thing should be handled together, one run at a time (a comment's thread).
- Instructions route by intent first ("a question: answer it; a change: …"). When you add an intent, check the tools' descriptions for "always" or "never" rules it would break.

**6. A test, on a real engine.** In the app's `test/` folder, like `examples/tickets/test/tickets.test.ts`: `createEngine` on `sqliteStorage(":memory:")`, then `engine.record` → `engine.claim` → `engine.callTool` → `engine.approve`, and `engine.close()` in `after()`.

**7. A scenario for the mocked model.** The mocked model plays the agent when no API key is set, and always in e2e. It knows only the scenarios in `packages/client/src/worker/script.ts`, shared by every harness, and says so for anything else. Add one for the new behaviour, and a case in the example's end-to-end test (`tests/<example>.test.ts`) to guard it. That test starts the app with `startApp` from `@substation/engine/testing` and plays the request over HTTP. A question is answered in the same run on the Claude Agent SDK and Hermes, and in a continuation run on Pi and the NeMo Agent Toolkit: a scenario that asks must handle both.

**8. `npm run check`.** It lists every interaction with its tools and policies, and fails on one the OS does not run.

If `@substation/kits` covers the item (text documents, comment threads, tasks, work in steps), start there instead: give the kit a store over your data in `agent/tools.ts` and list its parts in the interaction. See [Kits](#kits-ready-made-agent-modules).

## Policies and approvals

There are two kinds, and they never mix ([design](design.md#approvals)).

**Proposals: a human approves an action's effect.** An action with `policy: "propose"`, or a policy function that returns it, stores a proposal instead of executing; the agent does not wait. Policy functions let the app's users set the rules:

```ts
export const setNoteTitle = defineAction({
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
- Tool specs show the action's policy as `dynamic`. The verdict's `reason` is returned with the result, so the agent can say why (and the UI, through `useToolCall`, for calls applied directly).
- A top-level `rationale: string` in the input is stored as the proposal's `rationale`.

**Approval requests: the agent asks first.** "Rewrite §7 or just flag it?" The engine stores the request (`approval:<id>`), shows it at its `target` (by default the artifact the run is about) and records the answer; the harness pauses and resumes ([harnesses](harnesses.md)). A run has at most one open question at a time.

## Showing the agent in the page

`@substation/react` is the React connector. Wrap the app once. `onNavigate` is how a link in an agent component takes the reader to a place in your app: route to the artifact's page, and the connector then scrolls to the proposal (`data-substation-proposal`, set by `<Proposals>`) or to the element you marked `data-substation-artifact="thread:…"`. The connector never needs your router or editor:

```tsx
import "@substation/react/styles.css";

<SubstationProvider client={new SubstationBrowserClient({ user })} onNavigate={({ artifact }) => navigate(pathOf(artifact))}>
```

A run's changes read as their action's `label`, which the engine stores with each call: `defineAction({ ..., label: ({ edits }) => \`${edits.length} edits\` })`. Without one they read as the tool and its target (`propose_edit on doc:contract`).

Components cover the agent's side of a page. The app still renders its own content, e.g. what an edit changes, because only it knows its format:

```tsx
<AgentStatus about={`thread:${threadId}`} />        {/* working, waiting for an answer, or the outcome, with steps and effects */}
<Questions target={`thread:${threadId}`} />         {/* the agent's open questions, with option buttons or a text box */}
<Proposals target={`doc:${docId}`} tool="propose_edit" render={(call) => <Diff input={call.input} />} />
<RunEffects runId={runId} />                        {/* what a run changed: applied, proposed or refused, each linking to its place */}
<RunSteps runId={runId} />                          {/* the run's prompt and tool calls */}
<TextDocument blocks={doc.blocks} suggestions={useTextSuggestions(`doc:${docId}`)} highlights={anchors} onSelect={setSelection} />  {/* text with the agent's pending edits as tracked changes; a selection becomes { block, quote } */}
<EditProposals target={`doc:${docId}`} />           {/* Proposals for propose_edit, each edit a tracked change */}
<MentionTextarea value={body} onChange={…} />       {/* @agent marked as you type; Ctrl+Enter sends the form */}
<MentionText text={c.body} about={`comment:${c.id}`} />  {/* posted text; with about, the agent's status when it tags the agent */}
```

`AgentStatus` includes the agent's questions at `about`; use `Questions` for questions the agent put elsewhere. `MentionText` shows it under text that tags the agent, by `mentionsAgent(text)` from `@substation/core`, the rule your server uses for `meta.mentionsAgent`. The components show the agent's activity only; your app's own screens (lists, forms, settings) stay yours.

They are unstyled apart from `styles.css`: restyle them through their `data-substation` attributes and the `--substation-*` CSS variables, or use the hooks and render everything yourself:

```tsx
const { proposals, approve, reject } = useProposals(`doc:${docId}`);
const { pending, answer } = useApprovals(`comment:${commentId}`);
const { effects } = useRunEffects(runId);
// approve(p.id), reject(p.id); answer(q.id, { choice }) or answer(q.id, { text })
```

Without React, use `SubstationBrowserClient` from `@substation/react/client`, or the routes above.

## Kits: ready-made agent modules

`@substation/kits` has the agent's side of the artifacts most apps have, so you don't write it yourself. Each kit works on your data through a store you pass (plain functions over your database), and gives you parts to list in your own interactions:

| Kit | Tools | Resolvers | Also |
| --- | --- | --- | --- |
| `textDocuments(store, { docOf, rules, fallback })` | `read_document`, `propose_edit` (exact quotes, every problem reported at once, stale on approval when the text moved) | `document`, `related` | `policy`: your users' rules per document or section; `fallback` decides edits no rule covers |
| `commentThreads(store, { documents })` | `reply_to_thread` (only in the run's own thread) | `thread` | `trigger` (@agent, grouped by thread), `instructions`, `post` (a person's comment: checked, stored, recorded), `docOf`, `editMode` |
| `taskTracker(store, { people })` | `update_task` (never `done`), `comment_on_task`, `create_task` (only on the task the agent was tagged on) | `task`, `people` | `trigger`, `instructions`, `create` / `update` / `comment` (people's changes: stored, recorded) |
| `workflowSteps(store, { steps, people, signOff })` | `set_field` (one field, with its source; null when the request does not say), `submit_step` (to people for sign-off; refused until every field is set and the step's `ready` passes) | `step` | `trigger(name)` and `instructions(name)` per step, `own` / `saveData` / `flowOf` for your own step actions, `start` / `comment` / `approve` (people's changes: stored, recorded), `pending` |

```ts
// agent/tools.ts
export const comments = commentThreads(db.comments, { documents: db.documents });
export const docs = textDocuments(db.documents, { docOf: comments.docOf, rules: (docId) => db.rulesFor(docId), fallback: comments.editMode });

// server: a person's comment goes through the kit's door, which records the event that starts the run
await comments.post(engine, input, user);
```

`workflowSteps` runs work in steps: the agent does one, the people `signOff(step, flow)` names approve it, and only then is the next step handed to the agent (`step.updated` with `meta.turn = "agent"`, which the step's trigger starts on). A sign-off is a person's change, not a proposal ([design](design.md#approvals)). An @agent comment on a step in review hands it back with the comment as the request; while the agent works, it reaches the running agent like any new input. A flow's request is the customer's text. A step's own work beyond fields is your action: check the run's step with `own(stepId, run)` in its `check`, store its output with `saveData`, and give it `within: flowOf` so its changes are recorded on the flow, where the page watches (the quotes demo's `set_offer_lines` and `make_pdf`, in `examples/quotes/agent/tools.ts`). In React, `AgentFields` shows the fields live: a shimmer where the agent is still working, the one it set last marked, a field it set to null as missing.

`fallback(ctx, edit)` returns `{ decision: "auto" | "propose", reason? }` for an edit no rule covers, e.g. `auto` for a whitespace-only edit. A kit's `instructions` are a default: pass your own string to the interaction instead. When a kit does not fit, write the action with `defineAction`; there is no other way to extend one.

## Beyond localhost

Without options the handler trusts every request, including the `by` in approve, reject, answer and cancel: fine on localhost, which is where `os.serve()` listens unless you set `host` (or `HOST`). Anywhere else, pass `identify` (to `new AgentOS({ identify })` or `createHandler`), which says who is calling:

```ts
createHandler(engine, {
  identify: (req) =>
    req.headers.authorization === `Bearer ${process.env.SUBSTATION_TOKEN}` ? { kind: "agent", id: "worker" } // your harness
    : sessionUser(req),                                                                                    // the person, from your app's session cookie
});
```

Then a request with no caller gets 401; harness routes need an agent or system caller, and approving, rejecting and answering a human one; a `by` (or a human's event `actor`) in a body is replaced by the caller. Harness clients send `SUBSTATION_TOKEN` as `Authorization: Bearer …` (TypeScript and Python alike); the browser sends its cookies.

## Keeping your own server

For a server that cannot use `os.serve()`: another framework's server, or a process that only runs the engine. Everything else in this guide works the same.

The engine runs inside your app's process; harnesses reach it over HTTP.

```ts
// agent/engine.ts
import { createEngine, sqliteStorage } from "@substation/engine";
import * as defined from "./interactions.js";

export const engine = createEngine({ interactions: Object.values(defined), storage: sqliteStorage("substation.db") });
```

```ts
// server.ts
import { createServer } from "node:http";
import { createHandler } from "@substation/engine";
import { engine } from "./agent/engine.js";

const substation = createHandler(engine); // answers under /substation, calls next() for anything else
createServer((req, res) => substation(req, res, () => app(req, res))).listen(3000);
```

`app` is your own request handler. With Express or Connect, mount it as middleware instead: `app.use(createHandler(engine))`, before any body parser such as `express.json()` (mounted after one, it reads the parsed `req.body`).

Then, wherever your app makes a change a person asked for, record it:

```ts
await engine.record({
  artifact: `note:${note.id}`,
  change: "created",
  actor: { kind: "human", id: user.id, name: user.name },
  meta: { mentionsAgent: /(^|\s)@agent\b/i.test(note.text), target: `doc:${note.docId}` },
});
```

and start a worker with `SUBSTATION_URL=http://localhost:3000/substation`. `os.serve()` does all of this for you; this is for an app that keeps its own server.
