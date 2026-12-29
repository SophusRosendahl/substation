# Harnesses

For people connecting an agent harness to Substation, or wanting to know exactly what happens between a recorded change and a finished run. App developers do not need this page: see the [guide](guide.md).

A harness runs the agent loop. Substation never calls a model. The two talk over HTTP, so a harness can be written in any language; the types are in `packages/core/src/contract.ts`.

## Run lifecycle

```
recorded event ──trigger──▶ queued ──claim──▶ running ──finish──▶ done | needs_input | failed
                                               │    ▲
                           approval request ───▼    │ answered
                                          awaiting_approval

cancel: queued, running, awaiting_approval or needs_input ──▶ cancelled
```

1. **Trigger.** Your app records a human change: `useAgentic` in React (see the [guide](guide.md#connecting-an-item-in-react)), `station.record(event)` in process (`ctx.station` in an API route), or `POST /events`. Each interaction whose `trigger.on` is `<artifact type>.<change>` (e.g. `comment.created`) and whose `when` returns true gets a queued run. Its `about` is the event's artifact (`comment:c_1`). Changes made by agents, and the engine's own `run:`, `proposal:` and `approval:` events, never trigger.
   - **Groups.** `trigger.group(event)` says which events belong together (the documents demo: a comment's thread). An event whose interaction and group match a run that is still queued joins it as one more input (`run.inputs`, up to 10) instead of starting another run. A queued run waits while another run of its interaction and group is `running` or `awaiting_approval`, so input that arrives during a run goes, together, into the next one. Without `group`, every event gets its own run. A harness that claims with `midRun: true` gets such input in the run that is working instead: the engine refuses the agent's `finish` (outcome `done`) once with `code: "new_input"` and a `text` that carries the new events and the context that changed, and the agent handles them in the same run.
2. **Claim.** A harness asks for work with `POST /runs/claim` (`{ harness, interactions?, ask? }`), which waits up to about 20 s and returns `null` when nothing is queued (ask again). The engine runs the interaction's resolvers (each gets `trigger`, the first input, and `inputs`, all of them), compiles the prompt and returns a `ContextPackage`: `run` (`id`, `interaction`, `about`), `onBehalfOf`, **`prompt` (`system`, `user`)**, `inputs` (the events), `context` (keyed by resolver name), `instructions`, `tools`, and `continuation` for a continuation run. The compiled prompt is also the first entry of the run's detail. If a resolver throws, that run fails and the claim moves on.
   - **The prompt**. `system`: a fixed preamble, the interaction's instructions, how to ask the user, one `### <name>` section per resolver (its `render(value)`, or pretty JSON; cut at its `maxChars`, default 12 000, with a note), and the earlier question and answer on a continuation. `user`: the input events, one line each (who, what, which artifact, its `meta`). Harnesses use both as they are.
   - **`ask`.** A harness with its own "ask the user" tool names it (`AskUserQuestion`, `clarify`): its package has no `request_approval`, and the prompt says to ask with that tool.
3. **Tool calls.** `POST /runs/:runId/tools/:tool` with `{ input, idempotencyKey }`. The engine validates the input, applies the tool's policy and returns a `ToolResult`, whose `text` is what the model should see:
   - `executed`: applied; `output`, plus the policy's `reason` if it gave one. A change logs `<target> updated`, with `meta.target` set to the tool's `within` if it has one; a `readOnly` tool logs nothing.
   - `proposed`: stored as a proposal (`proposal:<id> created`, routed to the tool's target). Nothing changes until a human approves. The agent carries on.
   - `denied`: the policy refused it, or the tool is not in this interaction; `reason` says why.
   - `error`: bad input, a failing `check` or an exception in `execute`; `message` states the fix. With `code: "run_ended"` the run is over (finished, cancelled or timed out): stop the agent and do not call `finish`.

   Every call goes in the run's detail (`GET /runs/:runId`), and so does a question a harness asks with its own tool, as a `request_approval` call. `report_progress` adds a progress line there instead, which the UI shows live. In React, `useRun(runId)` returns the run and its detail, live; `<RunSteps runId>` renders it, marking each call `read`, `asked`, `applied`, `proposal`, `denied` or `error`.
4. **End.** The agent (or the harness on its behalf) calls the built-in `finish` with `{ outcome: "done" | "needs_input" | "failed", summary }`. A human can cancel with `POST /runs/:runId/cancel`. A run that ends `done`, `failed` or `cancelled` takes its open approval requests with it (they expire); after `needs_input` they stay open, and the answer continues the work.
5. **Lease.** A claimed run whose harness goes quiet (no claim, heartbeat, tool call or approval long-poll) for `runTimeoutMs` (a `createEngine` option, default 2 minutes) is ended: `failed`, or `needs_input` if it was waiting for an answer, so the answer still continues the work. `workLoop` and `work_loop` send `POST /runs/:runId/heartbeat` every 30 s while a handler works, so a long model call keeps its run, and a crashed worker frees the run's group within the lease.
6. **Continuations.** An agent that needs a human asks with an approval request and, unless its harness can wait, finishes `needs_input`. When the human answers, the engine queues a continuation run of the same interaction: `run.continues` links it to the earlier run, and its package has `continuation: { previousRun, approval }` with the answer. An answer that reaches a harness still long-polling for it goes to that run instead, and starts no new run.
7. **Proposals.** `POST /proposals/:id/approve` re-validates the stored input, evaluates the policy again (now with `approvedBy`; a deny answers 403 and the proposal stays pending), runs the tool's `check` and then `execute`. If the data moved on (`check` throws, or `execute` throws `StaleError`), the proposal becomes `stale` with the message in `staleReason` and nothing is applied. Otherwise it is `applied`, and `<target> updated` is logged with the approver as actor. `POST /proposals/:id/reject` rejects it. Only pending proposals can be approved or rejected.

## Routes

All under the mount path (default `/substation`). Bodies are JSON objects sent with `Content-Type: application/json`; errors are `{ error }` with a message that states the fix; every response has the `x-substation` header.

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

Every response carries `x-substation: <contract version>` (`CONTRACT_VERSION` in `@substation-ai/core`). The TypeScript, Python and React clients refuse an engine of another version, with the fix.

## Writing an adapter

A harness runs the agent loop; the adapter connects it to the engine. It must:

1. **Claim** runs and give the agent the prompt the engine compiled: `pkg.prompt.system` as the system prompt, `pkg.prompt.user` as the first user message. Do not build your own; if the harness insists on text of its own (Hermes opens with its identity), keep it short and put ours after it unchanged. Give it `pkg.tools` in the harness's tool format: name, the engine's description (it already says what `propose` and `dynamic` mean) and the JSON Schema, unchanged.
2. **Send every tool call to the engine** with `client.callTool(runId, tool, input, idempotencyKey)` and give the model `result.text`, flagged as an error for `denied` and `error` where the harness can. Never apply policy in the harness.
3. **Use one idempotency key per call**, unique within the run: the model's tool call id. A retry with the same key gets the stored result; the same key on a different tool is an error.
4. **Always end the run**: if the agent stops without calling `finish`, call it for the agent. Stop the agent when a result has `code: "run_ended"`. `runSession(pkg, client, log)` (Python: `RunSession`) does this part for every adapter: `session.call(tool, input, callId)` tracks finish, `run_ended` and questions, and `session.end({ text, problem })` ends the run as `needs_input`, `failed` or `done`.
5. **New input mid-run** (optional): if the harness can give the agent another user message in the same conversation, create the client with `midRun: true` (Python: `mid_run=True`). When `session.end()` returns `{ next }`, give `next` to the agent as its next user message and call `end` again when it stops. A model that calls `finish` itself gets the same text as the result of that call.
6. **Approvals**: if the harness has a native "ask the user" tool, name it at claim (`createClient({ harness, ask: "AskUserQuestion" })`) and map it to `client.requestApproval(runId, { question, options })`. It returns `{ answer }`, or `{ timedOut: true }` after `timeoutMs` (default 10 minutes); then finish `needs_input`, and a later answer starts a continuation run. Make sure Substation tools never trigger the harness's own approval prompt. A harness without such a tool (Pi) leaves `ask` out, gets the built-in `request_approval` tool and finishes `needs_input` after it.
7. **Isolate the harness.** A harness may bring its own context: config files, memory, a description of the directory it runs in. Turn that off, so the model sees the engine's prompt and nothing from the machine it runs on (`runWithClaudeAgent` gives Claude Code a throwaway home and only the key it is given; `run_with_hermes` gives Hermes a throwaway home and an empty working directory).

The adapters: Pi, `packages/client/src/pi.ts`; the Claude Agent SDK, `packages/client/src/claude-agent.ts`; Hermes (Python), `packages/client-py/src/substation_client/hermes.py`; the NVIDIA NeMo Agent Toolkit (Python), `packages/client-py/src/substation_client/nat.py`, which builds a toolkit workflow per run (its `tool_calling_agent`, with `finish` as a `return_direct` tool); both on the Python client `substation_client` (`Client`, `work_loop`, standard library only). The reference is the Pi adapter. `runWithPi(pkg, client, { model, maxTurns, signal })` converts the tools, forwards calls to tools the package doesn't have to the engine (so the model sees which tools exist), stops the agent after `finish` or `run_ended`, gives up after `maxTurns` (default 25) and ends the run itself when the model did not: `needs_input` after a question, `failed` with the reason after an error, `done` with the model's last text otherwise. If the engine can't be reached to end the run, it returns that end instead, and `workLoop` keeps retrying it. The ready worker `@substation-ai/client/worker` (`packages/client/src/worker/index.ts`, the `substation-worker` command), which Substation and the demos start, runs the harness named in `SUBSTATION_HARNESS` (Python harnesses through uv, as `python -m substation_client.worker`) with a real model when a key is set, and the scripted stand-in (`@substation-ai/client/mock`, scenarios in `src/worker/script.ts`) otherwise. On Pi it is `workLoop` around `runWithPi`:

```ts
import { createClient, workLoop } from "@substation-ai/client";
import { runWithPi } from "@substation-ai/client/pi";

const client = createClient({ harness: "pi" }); // engine URL from SUBSTATION_URL
const stop = new AbortController();
process.on("SIGTERM", () => stop.abort());
await workLoop(client, (pkg, { signal }) => runWithPi(pkg, client, { model, signal }), { signal: stop.signal });
```

`workLoop(client, handler, { signal, log })` claims runs one at a time and calls `handler(pkg, { signal, log })`. It ends each run with the `{ outcome, summary }` the handler returns, as `failed` if the handler throws or returns nothing, and leaves a run alone that already ended (the agent called `finish`, or a human cancelled). Claim errors are retried with backoff (1 s up to 30 s). When `signal` aborts, it stops claiming; pass the signal on to your agent so the run in progress stops too (it then ends `failed`, "Harness stopped before the run finished.", unless it finished).

A harness without a model, e.g. a scripted worker, is just a handler:

```ts
import { createClient, workLoop } from "@substation-ai/client";

const client = createClient({ url: "http://localhost:3000/substation", harness: "titler", interactions: ["note.mention"] });
await workLoop(client, async (pkg) => {
  const run = pkg.run.id;
  const note = pkg.context.note as { id: string; text: string };
  await client.callTool(run, "report_progress", { message: "Choosing a title…" }, "progress-1");
  const result = await client.callTool(run, "set_note_title", { noteId: note.id, title: note.text.slice(0, 40) }, "title-1");
  if (result.status === "error" || result.status === "denied") return { outcome: "failed", summary: result.text };
  return { outcome: "done", summary: "Suggested a title." };
});
```

The same in Python, with `substation_client` (`packages/client-py`):

```python
from substation_client import Client, RunEnd, work_loop

client = Client(harness="titler", interactions=["note.mention"])  # engine URL from SUBSTATION_URL

def handle(pkg, stop):
    run = pkg["run"]["id"]
    note = pkg["context"]["note"]
    result = client.call_tool(run, "set_note_title", {"noteId": note["id"], "title": note["text"][:40]}, "title-1")
    if result["status"] in ("error", "denied"):
        return RunEnd("failed", result["text"])
    return RunEnd("done", "Suggested a title.")

work_loop(client, handle)
```

`SUBSTATION_URL` (or `url`) must include the mount path, e.g. `http://localhost:3000/substation`; the client says so when it reaches a server that is not the engine.
