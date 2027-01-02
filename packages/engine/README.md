# @substation-ai/engine

> **Coding agents:** read [`AGENTS.md`](AGENTS.md) in this package before you write app code (or run `npx substation guide`). It has the one path, the steps and the rules.

`Substation`: the one object an app starts Substation with. It keeps the event log, checks every tool call against its policy, runs the agent on the harness and model you pick, and serves your app.

```bash
npm install @substation-ai/engine @substation-ai/react zod
npm install -D vite tsx        # to serve the page, and to run TypeScript
```

```ts
import { Substation, appApi, defineInteraction, defineTool } from "@substation-ai/engine";

const api = appApi({
  "GET /tickets/:id": ({ params }) => getTicket(params.id!),
  "POST /tickets/:id/comments": async ({ params, body }) => addComment(params.id!, "Sam", (await body(commentInput)).body),
});

const station = new Substation({ interactions: [ticketMention], api, intent: new URL("./agent/intent.yaml", import.meta.url) });
await station.serve({ app: import.meta.dirname }); // pages, your API, the engine under /substation, the worker: one port
```

## Substation

| | |
| --- | --- |
| `new Substation({ interactions, api, intent, harness, model, apiKey, data, identify })` | Every option has a default: Pi, the first API key in `.env` (else the scripted agent), `data/` for the log |
| `station.serve({ app, port, host, hint })` | Vite in development, the `dist` build with `NODE_ENV=production`. Without `app`: no front end, only the engine, your API and the agent. Listens on localhost unless told otherwise |
| `station.record(event)` | Record a person's change from server code (`ctx.station` in an API route) |
| `station.runs(ref)`, `station.run(id)`, `station.waitForAgent(ref)`, `station.events(ref)` | Read what the agent did, and the event log |
| `station.stop()` | Finish the calls in progress, then close |

## The `substation` command

```bash
npx substation check        # in an app's folder: is its agent wired correctly?
npx substation intent       # write or refresh agent/intent.yaml: input types and their tools, for you to add cases
npx substation eval         # play those cases on the model and report what the agent did (--mock: with the scripted agent, which plays them as written)
npx substation setup        # ask who plays the agent (the scripted agent, or a real model and its key) and save it in .env
```

`check` loads `agent/station.ts`, `agent/interactions.ts` and the app's tools, lists every interaction with its tools and policies as JSON, and exits 1 on an error: an exported interaction Substation does not run, a duplicate name, an invalid input schema, or a change renamed in a component while its trigger and evals were not. Each issue states its fix.

`agent/intent.yaml` holds what the agent should do, by example: for each input type, cases of a specific input and the right output. The agent's instructions are written from the cases, and `substation eval` plays them. Pass it as `new Substation({ intent: new URL("./intent.yaml", import.meta.url) })`.

`npx substation guide` prints [`AGENTS.md`](AGENTS.md): how to build an app on Substation, written for a coding agent. Point your app's own `AGENTS.md` or `CLAUDE.md` at it.

## Testing an app end to end

```ts
import { startApp } from "@substation-ai/engine/testing";

const app = await startApp(new URL("..", import.meta.url));   // the folder with server.ts
after(() => app.stop());
await app.post("/api/tickets/t_1/comments", { body: "@agent take this one" });
await app.until("the ticket done", async () => (await app.json("/api/tickets/t_1")).status === "done");
```

It starts the app as `npm run dev` does, with the scripted agent, a free port and a throwaway data folder. `app.runs(target)`, `app.detail(runId)` and `app.events(target)` read what the agent did. The example apps' end-to-end tests (`examples/*/test/e2e.ts`) are written with it.

## Also here

- `appApi(routes)`, `HttpError`: the app's own API (`src/app.ts`).
- `createEngine`, `createHandler`, `sqliteStorage`: what Substation is built on, for a server that cannot use `station.serve()`. See [Keeping your own server](https://github.com/SophusRosendahl/substation/blob/main/docs/own-server.md).

Source: `src/substation.ts` (Substation), `src/engine.ts` (runs, policy, proposals, approval requests), `src/http.ts` (the HTTP contract harnesses speak), `src/storage.ts` (SQLite, `node:sqlite`).
