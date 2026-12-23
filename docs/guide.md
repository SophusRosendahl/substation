# Developer guide

How a run moves through the engine, how to connect a harness, how to add agentos to a Node app without Vite, and how approvals work. The types are in `packages/core/src/contract.ts`; the rules for changing this repo are in `AGENTS.md`.

## Run lifecycle

```
recorded event ──trigger──▶ queued ──claim──▶ running ──finish──▶ done | needs_input | failed
                                               │    ▲
                           approval request ───▼    │ answered
                                          awaiting_approval

cancel: queued, running, awaiting_approval or needs_input ──▶ cancelled
```

1. **Trigger.** Your app records a human change: `useAgentic` in React (see "Connecting an item in React"), `os.record(event)` in process (`ctx.os` in an API route), or `POST /events`. Each interaction whose `trigger.on` is `<artifact type>.<change>` (e.g. `comment.created`) and whose `when` returns true gets a queued run. Its `about` is the event's artifact (`comment:c_1`). Changes made by agents, and the engine's own `run:`, `proposal:` and `approval:` events, never trigger.
   - **Groups.** `trigger.group(event)` says which events belong together (the demo: a comment's thread, a ticket). An event whose interaction and group match a run that is still queued joins it as one more input (`run.inputs`, up to 10) instead of starting another run. A queued run waits while another run of its interaction and group is `running` or `awaiting_approval`, so input that arrives during a run goes, together, into the next one. Without `group`, every event gets its own run. A harness that claims with `midRun: true` gets such input in the run that is working instead: the engine refuses the agent's `finish` (outcome `done`) once with `code: "new_input"` and a `text` that carries the new events and the context that changed, and the agent handles them in the same run. (`docs/BRIEF-agent-interface.md` §4.)
2. **Claim.** A harness asks for work with `POST /runs/claim` (`{ harness, interactions?, ask? }`), which waits up to about 20 s and returns `null` when nothing is queued (ask again). The engine runs the interaction's resolvers (each gets `trigger`, the first input, and `inputs`, all of them), compiles the prompt and returns a `ContextPackage`: `run` (`id`, `interaction`, `about`), `onBehalfOf`, **`prompt` (`system`, `user`)**, `inputs` (the events), `context` (keyed by resolver name), `instructions`, `tools`, and `continuation` for a continuation run. The compiled prompt is also the first entry of the run's detail. If a resolver throws, that run fails and the claim moves on.
   - **The prompt** (`docs/BRIEF-agent-interface.md` §1, §3). `system`: a fixed preamble, the interaction's instructions, how to ask the user, one `### <name>` section per resolver (its `render(value)`, or pretty JSON; cut at its `maxChars`, default 12 000, with a note), and the earlier question and answer on a continuation. `user`: the input events, one line each (who, what, which artifact, its `meta`). Harnesses use both as they are.
   - **`ask`.** A harness with its own "ask the user" tool names it (`AskUserQuestion`, `clarify`): its package has no `request_approval`, and the prompt says to ask with that tool.
3. **Tool calls.** `POST /runs/:runId/tools/:tool` with `{ input, idempotencyKey }`. The engine validates the input, applies the action's policy and returns a `ToolResult`, whose `text` is what the model should see:
   - `executed`: applied; `output`, plus the policy's `reason` if it gave one. A change logs `<target> updated`, with `meta.target` set to the action's `within` if it has one; a `readOnly` action logs nothing.
   - `proposed`: stored as a proposal (`proposal:<id> created`, routed to the action's target). Nothing changes until a human approves. The agent carries on.
   - `denied`: the policy refused it, or the tool is not in this interaction; `reason` says why.
   - `error`: bad input, a failing `check` or an exception in `execute`; `message` states the fix. With `code: "run_ended"` the run is over (finished, cancelled or timed out): stop the agent and do not call `finish`.

   Every call goes in the run's detail (`GET /runs/:runId`). `report_progress` adds a progress line there instead, which the UI shows live. In React, `useRun(runId)` returns the run and its detail, live; the demo's **Steps** view (`examples/contract-review/src/components/RunTimeline.tsx`) renders it, marking each call `read`, `applied`, `proposal`, `denied` or `error`.
4. **End.** The agent (or the harness on its behalf) calls the built-in `finish` with `{ outcome: "done" | "needs_input" | "failed", summary }`. A human can cancel with `POST /runs/:runId/cancel`. A run that ends `done`, `failed` or `cancelled` takes its open approval requests with it (they expire); after `needs_input` they stay open, and the answer continues the work.
5. **Lease.** A claimed run whose harness goes quiet (no claim, heartbeat, tool call or approval long-poll) for `runTimeoutMs` (a `createEngine` option, default 2 minutes) is ended: `failed`, or `needs_input` if it was waiting for an answer, so the answer still continues the work. `workLoop` and `work_loop` send `POST /runs/:runId/heartbeat` every 30 s while a handler works, so a long model call keeps its run, and a crashed worker frees the run's group within the lease.
6. **Continuations.** An agent that needs a human asks with an approval request and, unless its harness can wait, finishes `needs_input`. When the human answers, the engine queues a continuation run of the same interaction: `run.continues` links it to the earlier run, and its package has `continuation: { previousRun, approval }` with the answer. An answer that reaches a harness still long-polling for it goes to that run instead, and starts no new run.
7. **Proposals.** `POST /proposals/:id/approve` re-validates the stored input, evaluates the policy again (now with `approvedBy`; a deny answers 403 and the proposal stays pending), runs the action's `check` and then `execute`. If the data moved on (`check` throws, or `execute` throws `StaleError`), the proposal becomes `stale` with the message in `staleReason` and nothing is applied. Otherwise it is `applied`, and `<target> updated` is logged with the approver as actor. `POST /proposals/:id/reject` rejects it. Only pending proposals can be approved or rejected.

### Routes

All under the mount path (default `/agentos`). Bodies are JSON objects sent with `Content-Type: application/json`; errors are `{ error }` with a message that states the fix; every response has the `x-agentos` header.

| Route | Used by | Returns |
| --- | --- | --- |
| `POST /runs/claim` `{ harness, interactions?, ask?, midRun? }` | harness | `ContextPackage` or `null` |
| `POST /runs/:runId/heartbeat` `{}` | harness, every 30 s while the model works | `{ status, active }`; `active: false` means the run ended elsewhere: stop |
| `POST /runs/:runId/tools/:tool` `{ input, idempotencyKey }` | harness | `ToolResult` |
| `POST /runs/:runId/approvals` `{ question, options?, target?, expiresAt? }` | harness with an "ask the user" hook | `ApprovalRequest` |
| `GET /approvals/:id?wait=<ms>` | harness | the request, once answered or expired, or after `wait` (max 60 s) |
| `POST /events` `EventInput` | app | `LogEvent` |
| `GET /events/stream?target=<ref>&after=<seq>` | UI | Server-sent `LogEvent`s whose artifact or `meta.target` is a target (repeat `target` for several); `after` or `Last-Event-ID` resumes without gaps |
| `GET /proposals?target=<ref>` | UI | `Proposal[]` |
| `POST /proposals/:id/approve`, `/reject` `{ by }` | UI | `Proposal` |
| `GET /approvals?target=<ref>` | UI | `ApprovalRequest[]` |
| `POST /approvals/:id/answer` `{ choice }` or `{ text }`, plus `by` | UI | `ApprovalRequest` |
| `GET /runs?target=<ref>` | UI | `RunView[]`, newest first, with the latest progress line |
| `GET /runs/:runId` | anyone | `{ run, detail }` |
| `POST /runs/:runId/cancel` `{ by }` | UI | `Run` |

`by` is a `Principal`: `{ kind: "human", id: "u_1", name?: "Sam" }`.

## Writing a harness adapter

A harness runs the agent loop; the adapter connects it to the engine. It must:

1. **Claim** runs and give the agent the prompt the engine compiled: `pkg.prompt.system` as the system prompt, `pkg.prompt.user` as the first user message. Do not build your own; if the harness insists on text of its own (Hermes opens with its identity), keep it short and put ours after it unchanged. Give it `pkg.tools` in the harness's tool format: name, the engine's description (it already says what `propose` and `dynamic` mean) and the JSON Schema, unchanged.
2. **Send every tool call to the engine** with `client.callTool(runId, tool, input, idempotencyKey)` and give the model `result.text`, flagged as an error for `denied` and `error` where the harness can. Never apply policy in the harness.
3. **Use one idempotency key per call**, unique within the run: the model's tool call id. A retry with the same key gets the stored result; the same key on a different tool is an error.
4. **Always end the run**: if the agent stops without calling `finish`, call it for the agent. Stop the agent when a result has `code: "run_ended"`. `runSession(pkg, client, log)` (Python: `RunSession`) does this part for every adapter: `session.call(tool, input, callId)` tracks finish, `run_ended` and questions, and `session.end({ text, problem })` ends the run as `needs_input`, `failed` or `done`.
5. **New input mid-run** (optional): if the harness can give the agent another user message in the same conversation, create the client with `midRun: true` (Python: `mid_run=True`). When `session.end()` returns `{ next }`, give `next` to the agent as its next user message and call `end` again when it stops. A model that calls `finish` itself gets the same text as the result of that call.
6. **Approvals**: if the harness has a native "ask the user" tool, name it at claim (`createClient({ harness, ask: "AskUserQuestion" })`) and map it to `client.requestApproval(runId, { question, options })`. It returns `{ answer }`, or `{ timedOut: true }` after `timeoutMs` (default 10 minutes); then finish `needs_input`, and a later answer starts a continuation run. Make sure agentos tools never trigger the harness's own approval prompt. A harness without such a tool (Pi) leaves `ask` out, gets the built-in `request_approval` tool and finishes `needs_input` after it.
7. **Isolate the harness.** A harness may bring its own context: config files, memory, a description of the directory it runs in. Turn that off, so the model sees the engine's prompt and nothing from the machine it runs on (`runWithClaudeAgent` gives Claude Code a throwaway home and only the key it is given; `run_with_hermes` gives Hermes a throwaway home and an empty working directory).

The adapters: Pi, `packages/client/src/pi.ts`; the Claude Agent SDK, `packages/client/src/claude-agent.ts`; Hermes (Python), `packages/client-py/src/agentos_client/hermes.py`; the NVIDIA NeMo Agent Toolkit (Python), `packages/client-py/src/agentos_client/nat.py`, which builds a toolkit workflow per run (its `tool_calling_agent`, with `finish` as a `return_direct` tool); both on the Python client `agentos_client` (`Client`, `work_loop`, standard library only). The reference is the Pi adapter. `runWithPi(pkg, client, { model, maxTurns, signal })` converts the tools, forwards calls to tools the package doesn't have to the engine (so the model sees which tools exist), stops the agent after `finish` or `run_ended`, gives up after `maxTurns` (default 25) and ends the run itself when the model did not: `needs_input` after a question, `failed` with the reason after an error, `done` with the model's last text otherwise. If the engine can't be reached to end the run, it returns that end instead, and `workLoop` keeps retrying it. The ready worker `@agentos/client/worker` (`packages/client/src/worker/index.ts`, the `agentos-worker` command), which AgentOS and the demos start, runs the harness named in `AGENTOS_HARNESS` (Python harnesses through uv, as `python -m agentos_client.worker`) with a real model when a key is set, and the scripted stand-in (`@agentos/client/mock`, scenarios in `src/worker/script.ts`) otherwise. On Pi it is `workLoop` around `runWithPi`:

```ts
import { createClient, workLoop } from "@agentos/client";
import { runWithPi } from "@agentos/client/pi";

const client = createClient({ harness: "pi" }); // engine URL from AGENTOS_URL
const stop = new AbortController();
process.on("SIGTERM", () => stop.abort());
await workLoop(client, (pkg, { signal }) => runWithPi(pkg, client, { model, signal }), { signal: stop.signal });
```

`workLoop(client, handler, { signal, log })` claims runs one at a time and calls `handler(pkg, { signal, log })`. It ends each run with the `{ outcome, summary }` the handler returns, as `failed` if the handler throws or returns nothing, and leaves a run alone that already ended (the agent called `finish`, or a human cancelled). Claim errors are retried with backoff (1 s up to 30 s). When `signal` aborts, it stops claiming; pass the signal on to your agent so the run in progress stops too (it then ends `failed`, "Harness stopped before the run finished.", unless it finished).

A harness without a model, e.g. a scripted worker, is just a handler:

```ts
import { createClient, workLoop } from "@agentos/client";

const client = createClient({ url: "http://localhost:3000/agentos", harness: "titler", interactions: ["note.mention"] });
await workLoop(client, async (pkg) => {
  const run = pkg.run.id;
  const note = pkg.context.note as { id: string; text: string };
  await client.callTool(run, "report_progress", { message: "Choosing a title…" }, "progress-1");
  const result = await client.callTool(run, "set_note_title", { noteId: note.id, title: note.text.slice(0, 40) }, "title-1");
  if (result.status === "error" || result.status === "denied") return { outcome: "failed", summary: result.text };
  return { outcome: "done", summary: "Suggested a title." };
});
```

The same in Python, with `agentos_client` (`packages/client-py`):

```python
from agentos_client import Client, RunEnd, work_loop

client = Client(harness="titler", interactions=["note.mention"])  # engine URL from AGENTOS_URL

def handle(pkg, stop):
    run = pkg["run"]["id"]
    note = pkg["context"]["note"]
    result = client.call_tool(run, "set_note_title", {"noteId": note["id"], "title": note["text"][:40]}, "title-1")
    if result["status"] in ("error", "denied"):
        return RunEnd("failed", result["text"])
    return RunEnd("done", "Suggested a title.")

work_loop(client, handle)
```

`AGENTOS_URL` (or `url`) must include the mount path, e.g. `http://localhost:3000/agentos`; the client says so when it reaches a server that is not the engine.

## AgentOS: one object for your app

`new AgentOS()` is where an app starts with agentos. It keeps the event log, runs the agent on the harness and model you pick, and serves your app with agentos connected. The notebook (`notebooks/build-an-agentic-app.ipynb`) builds an app on it from scratch; in an app, the same lines go in its server.

```ts
import { AgentOS } from "@agentos/engine";

const os = new AgentOS({
  harness: "pi",                           // "pi" (default), "claude-agent", "hermes" or "nat"
  model: "anthropic/claude-sonnet-4-6",    // "provider/model-id", or "mock" (the default): a scripted stand-in
  apiKey: process.env.ANTHROPIC_API_KEY,   // to the worker only; never in the log or the page
  api,                                     // your appApi: served, and what starters read items through
  data: "data",                            // the event log, data/agentos.db
});
await os.serve({ app: ".", port: 5173 });  // Vite (your vite.config.ts), your API, the engine under /agentos, and the worker
os.tools(updateTicket, commentOnTicket);   // tools every starter offers
os.add(ticketMention);                     // your own interactions
```

- **Starters.** The first time a person tags @agent on a change nothing handles (`ticket.commented`), AgentOS sets up a starter in memory: a resolver that reads the item through your API's `GET /tickets/:id`, the starter instructions, and every tool given to `tools()`. It then starts the agent on that change. An interaction you `add()` on the same change replaces it. Starters are for development: with `NODE_ENV=production` only the interactions you gave run, unless you pass `starters: true`. (The Vite plugin alone writes the same starter as files: see "The starter agent setup".)
- **Live changes.** `add()` and `tools()` build a new engine on the same log at once. The browser and the worker reconnect to it, so a notebook cell or a reload of your server changes what the agent does without losing anything.
- **Reading runs.** `os.record(event)` records a person's change from server code. `os.runs("ticket:t_1")` lists the agent's runs, and `os.run(id)` returns one with its detail (`detail[0]` is the prompt: `system` and `user`). `await os.waitForAgent("ticket:t_1")` waits until it is done. In a notebook, `os`, a run and `os.view()` show themselves.
- **Errors state the fix.** An unknown harness, a model without its provider, or a key with no model throws with what to pass instead.

`createEngine` and the Vite plugin below are what AgentOS is built on; use them directly when you need a part on its own.

## The app's API and its server

An app's own API is a set of routes. Each route gets `os`, the AgentOS serving the API, to record the person's change once it is saved:

```ts
// server/api.ts
import { appApi, HttpError } from "@agentos/engine";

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

The app's OS and its server are two short files (as in `examples/contract-review` and `examples/quotes`):

```ts
// agent/os.ts
import { AgentOS } from "@agentos/engine";
import { api } from "../server/api.js";
import * as interactions from "./interactions.js";

export const os = new AgentOS({ interactions: Object.values(interactions), api });
```

```ts
// server.ts
import { os } from "./agent/os.js";

await os.serve({ app: import.meta.dirname });
```

`tsx watch server.ts` in development: Vite serves the pages (with the app's `vite.config.ts`, which needs no agentos plugin), and the server restarts when a server file changes. `NODE_ENV=production tsx server.ts` after `vite build`: the build in `dist` instead. Either way the API, the engine under `/agentos` and the worker come with it, on `PORT` (default 5173). The worker is `@agentos/client/worker`: the harness in `AGENTOS_HARNESS` (default Pi), the model in `AGENTOS_MODEL` or the first provider key in the environment or the app's `.env`, else the mocked model. To run workers elsewhere, set `AGENTOS_WORKER=off` and start them with `AGENTOS_URL=http://<host>:<port>/agentos agentos-worker`.

AgentOS is built on parts you can also use alone: `createEngine` (the engine), `createHandler` (its HTTP handler), `serveApp({ engine, api, dist })` (a production server for one engine) and the Vite plugin, `agentos({ engine, api, worker })` from `@agentos/engine/vite`, which serves an engine module (`./agent/engine.ts`, written when missing) in Vite's dev server, starts a worker and writes starter setups as files (see below).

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

The engine sets the signed-in person as the actor when the handler has `identify` (see below); without it, it trusts the browser, which is fine on localhost only. Server code records the same event with `os.record()` (`ctx.os` in an API route).

## The starter agent setup

React marks what wakes the agent (`useAgentic`). The server marks what it reads and what it can do. You don't have to write the part that ties them together: the first time a person tags @agent on a kind of change no interaction handles, say `ticket.commented`, the dev server writes it. (AgentOS sets up the same starter in memory instead: see "AgentOS: one object for your app".)

- `agent/engine.ts` and `agent/interactions.ts`, if the app has no engine yet: written when the page or the worker first reaches the engine.

- `agent/ticket.ts` holds the `ticket` resolver, which reads the item through your API's `GET /tickets/:id` (`api.request`, in process) when that route exists. Without one, it holds a line to fill in, and until then the run fails with that instruction. It also holds the `ticket.commented` interaction, which wakes the agent when the change tags @agent and offers every tool in `agent/tools.ts`.
- `agent/tools.ts` (if missing): what the agent can do. Every export is a tool, made with `defineAction`, whether or not people can do the same in the UI.
- One line in `agent/interactions.ts` registers the interaction.

The engine reloads and starts the agent on the change that was waiting, so the first tag gets an answer (from the mocked model when no key is set). The files are yours: they are never overwritten. `agentos({ scaffold: false })` or `AGENTOS_SCAFFOLD=off` turns this off. Outside Vite, `scaffoldAgent({ root, event, api })` writes the same files, and `engine.onUnmatched(listener)` tells you which changes no interaction handles.

## Adding agentos to a Node app without Vite

The engine runs inside your app's process; harnesses reach it over HTTP.

```ts
// agent/engine.ts
import { createEngine, sqliteStorage } from "@agentos/engine";
import * as defined from "./interactions.js";

export const engine = createEngine({ interactions: Object.values(defined), storage: sqliteStorage("agentos.db") });
```

```ts
// server.ts
import { createServer } from "node:http";
import { createHandler } from "@agentos/engine";
import { engine } from "./agent/engine.js";

const agentos = createHandler(engine); // answers under /agentos, calls next() for anything else
createServer((req, res) => agentos(req, res, () => app(req, res))).listen(3000);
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

and start a worker with `AGENTOS_URL=http://localhost:3000/agentos`. AgentOS (above) does all of this for you; this is for an app that keeps its own server.

Without options the handler trusts every request, including the `by` in approve, reject, answer and cancel: fine on localhost, which is where `os.serve()` and `serveApp()` listen unless you set `host` (or `HOST`). Anywhere else, pass `identify` (to `new AgentOS({ identify })`, `serveApp` or `createHandler`), which says who is calling:

```ts
createHandler(engine, {
  identify: (req) =>
    req.headers.authorization === `Bearer ${process.env.AGENTOS_TOKEN}` ? { kind: "agent", id: "worker" } // your harness
    : sessionUser(req),                                                                                    // the person, from your app's session cookie
});
```

Then a request with no caller gets 401; harness routes need an agent or system caller, and approving, rejecting and answering a human one; a `by` (or a human's event `actor`) in a body is replaced by the caller. Harness clients send `AGENTOS_TOKEN` as `Authorization: Bearer …` (TypeScript and Python alike); the browser sends its cookies.

Every response carries `x-agentos: <contract version>` (`CONTRACT_VERSION` in `@agentos/core`). The TypeScript, Python and React clients refuse an engine of another version, with the fix.

## Kits: ready-made agent modules

`@agentos/kits` has the agent's side of the artifacts most apps have, so you don't write it yourself. Each kit works on your data through a store you pass (plain functions over your database), and gives you parts to list in your own interactions:

| Kit | Tools | Resolvers | Also |
| --- | --- | --- | --- |
| `textDocuments(store, { docOf, rules, fallback })` | `read_document`, `propose_edit` (exact quotes, every problem reported at once, stale on approval when the text moved) | `document`, `related` | `policy`: your users' rules per document or section; `fallback` decides edits no rule covers |
| `commentThreads(store, { documents })` | `reply_to_thread` (only in the run's own thread) | `thread` | `trigger` (@agent, grouped by thread), `instructions`, `post` (a person's comment: checked, stored, recorded), `docOf`, `editMode` |
| `taskTracker(store, { people })` | `update_task` (never `done`), `comment_on_task`, `create_task` (only on the task the agent was tagged on) | `task`, `people` | `trigger`, `instructions`, `create` / `update` / `comment` (people's changes: stored, recorded) |
| `workflowSteps(store, { steps, people, signOff })` | `set_field` (one field, with its source; null when the request does not say), `submit_step` (to people for sign-off; refused until every field is set and the step's `ready` passes) | `step` | `trigger(name)` and `instructions(name)` per step, `own` / `saveData` / `flowOf` for your own step actions, `start` / `comment` / `approve` (people's changes: stored, recorded), `pending` |

```ts
// agent/actions.ts
export const comments = commentThreads(db.comments, { documents: db.documents });
export const docs = textDocuments(db.documents, { docOf: comments.docOf, rules: (docId) => db.rulesFor(docId), fallback: comments.editMode });

// server: a person's comment goes through the kit's door, which records the event that starts the run
await comments.post(engine, input, user);
```

`workflowSteps` runs work in steps: the agent does one, the people `signOff(step, flow)` names approve it, and only then is the next step handed to the agent (`step.updated` with `meta.turn = "agent"`, which the step's trigger starts on). A sign-off is a person's change, not a proposal (`docs/BRIEF-approvals.md`). An @agent comment on a step in review hands it back with the comment as the request; while the agent works, it reaches the running agent like any new input. A flow's request is the customer's text. A step's own work beyond fields is your action: check the run's step with `own(stepId, run)` in its `check`, store its output with `saveData`, and give it `within: flowOf` so its changes are recorded on the flow, where the page watches (the quotes demo's `set_offer_lines` and `make_pdf`, in `examples/quotes/agent/actions.ts`). In React, `AgentFields` shows the fields live: a shimmer where the agent is still working, the one it set last marked, a field it set to null as missing.

`fallback(ctx, edit)` returns `{ decision: "auto" | "propose", reason? }` for an edit no rule covers, e.g. `auto` for a whitespace-only edit. A kit's `instructions` are a default: pass your own string to the interaction instead. When a kit does not fit, write the action with `defineAction`; there is no other way to extend one.

## Approvals

There are two kinds, and they never mix (`docs/BRIEF-approvals.md`).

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

**Approval requests: the agent asks first.** "Rewrite §7 or just flag it?" The engine stores the request (`approval:<id>`), shows it at its `target` (by default the artifact the run is about) and records the answer; the harness pauses and resumes (see the adapter section). A run has at most one open question at a time.

**In the UI**, `@agentos/react` is the React connector. Wrap the app once. `onNavigate` is how a link in an agent component takes the reader to a place in your app: route to the artifact's page, and the connector then scrolls to the proposal (`data-agentos-proposal`, set by `<Proposals>`) or to the element you marked `data-agentos-artifact="thread:…"`. The connector never needs your router or editor:

```tsx
import "@agentos/react/styles.css";

<AgentosProvider client={new AgentosBrowserClient({ user })} onNavigate={({ artifact }) => navigate(pathOf(artifact))}>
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

`AgentStatus` includes the agent's questions at `about`; use `Questions` for questions the agent put elsewhere. `MentionText` shows it under text that tags the agent, by `mentionsAgent(text)` from `@agentos/core`, the rule your server uses for `meta.mentionsAgent`. The components show the agent's activity only; your app's own screens (lists, forms, settings) stay yours.

They are unstyled apart from `styles.css`: restyle them through their `data-agentos` attributes and the `--agentos-*` CSS variables, or use the hooks and render everything yourself:

```tsx
const { proposals, approve, reject } = useProposals(`doc:${docId}`);
const { pending, answer } = useApprovals(`comment:${commentId}`);
const { effects } = useRunEffects(runId);
// approve(p.id), reject(p.id); answer(q.id, { choice }) or answer(q.id, { text })
```

Without React, use `AgentosBrowserClient` from `@agentos/react/client`, or the routes above.
