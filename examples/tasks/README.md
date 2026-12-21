# Build an agentic ticket tracker in four steps

This folder is a plain React ticket tracker with no agent in it. In four steps you connect it to agentos, and the agent then picks up tickets, comments on them and hands them back to you. Each step is a small change you make yourself; agentos writes the rest.

Run it from the repo root (Node 22.13 or newer, no API key needed: a mocked model plays the agent):

```bash
npm install
npm run dev:tasks   # http://localhost:5173
```

Or follow it in a notebook: `npm run notebook` opens [`build.ipynb`](build.ipynb) in JupyterLab. Its cells make each change on a copy of the app, start it, and open it in the notebook so you can try it. It needs [Deno](https://deno.com) with its Jupyter kernel (`deno jupyter --install`) and [uv](https://docs.astral.sh/uv/); any Jupyter that has the Deno kernel works too.

| Step | You | agentos |
| --- | --- | --- |
| 1. The app | Nothing: it is in the repo | Serves your API in dev |
| 2. Connect | Wrap the page's saves in `useAgentic`, add the provider and a worker | Records each save as an event |
| 3. Tag @agent | Comment `@agent …` on a ticket | Writes `agent/` and starts the agent |
| 4. Tools | Say what the agent may do, in `agent/tools.ts` | Checks each call against its policy |

## 1. The app

An ordinary app: a ticket list, a ticket page with a status menu and comments, and an API.

- `server/schema.ts`: a ticket, and `ticketChange`, the change people make with the status menu.
- `server/db.ts`: tickets in a JSON file under `data/`.
- `server/api.ts`: the API, routes in `appApi` (`GET /tickets/:id`, `PATCH /tickets/:id`, `POST /tickets/:id/comments`). Any router would do for the app; with `appApi`, agentos can read a ticket through your own route in step 3.
- `src/App.tsx`: the page. Its saves sit in one object, `act`, named by what happened to the ticket: `commented`, `updated`.
- `vite.config.ts`: `agentos({ api: "./server/api.ts" })` serves the API in dev. Nothing else of agentos runs yet.

Open the app, change a status, add a comment. No agent sees any of it.

## 2. Connect

Three small changes. Make them by hand, or apply them from the repo root:

```bash
git apply examples/tasks/steps/2-connect.patch
```

`src/App.tsx`: pass the page's saves through `useAgentic`. Each still saves as before; after it succeeds, the change is recorded in the event log as `ticket:<id>` + `commented` (or `updated`). A comment that tags `@agent` is marked so the agent can wake on it.

```diff
+import { useAgentic } from "@agentos/react";
 ...
-  const act = {
+  const act = useAgentic(`ticket:${id}`, {
     commented: (body: string) => api.comment(id, body),
     updated: (status: Ticket["status"]) => api.change(id, { status }),
-  };
+  }, { onChange: () => (reload(), onChanged()) });
 ...
+      {act.run && <p className="agent">Agent: {act.active ? (act.run.progress ?? "working…") : (act.run.summary ?? act.run.status)}</p>}
```

`onChange` reloads the ticket when anyone changes it, the agent included. `act.run` is the agent's latest run on the ticket: its progress while it works, then its answer.

`src/main.tsx`: the provider, with the person using the app.

```diff
+const client = new AgentosBrowserClient({ user: { kind: "human", id: "u_sam", name: "Sam" } });
+
 createRoot(document.getElementById("root")!).render(
-  <App />
+  <AgentosProvider client={client}>
+    <App />
+  </AgentosProvider>,
 );
```

`vite.config.ts`: a worker, the process that runs the agent (here Pi; `npm run dev:tasks` swaps in the mocked model).

```diff
-  plugins: [react(), agentos({ api: "./server/api.ts" })],
+  plugins: [react(), agentos({ api: "./server/api.ts", worker: "@agentos/client/pi-worker" })],
```

Restart `npm run dev:tasks`. When the page loads, agentos writes `agent/engine.ts` and an empty `agent/interactions.ts`: the engine that keeps the event log.

## 3. Tag @agent

On a ticket, comment `@agent what's blocking this?`. Nothing handles `ticket.commented` yet, so agentos writes a starter setup and starts the agent on your comment:

```
[agentos] ticket.commented had no interaction, so agentos wrote agent/ticket.ts, agent/tools.ts, agent/interactions.ts. They are yours: edit them.
```

- `agent/ticket.ts`: what the agent reads (the ticket, through your `GET /tickets/:id`) and the interaction that wakes it when a comment tags `@agent`.
- `agent/tools.ts`: what the agent can do. Empty for now, so it can only answer.
- `agent/interactions.ts`: one line that registers the interaction.

The agent's answer shows on the ticket. With no tools, it can read and reply, but not change anything.

## 4. Give the agent tools

Every export of `agent/tools.ts` is a tool the agent may call. Apply the step, or write it yourself:

```bash
git apply examples/tasks/steps/4-tools.patch
```

```ts
/** The change people make with the status menu, as a tool: one schema and one save for both. */
export const updateTicket = defineAction({
  name: "update_ticket",
  description: "Move the ticket to another status (todo, in_progress, in_review) or assign it. Only a person moves a ticket to done.",
  input: ticketChange.extend({ ticketId }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  label: ({ status, assignee }) => [status && `Moved to ${status.replace("_", " ")}`, assignee && `assigned to ${assignee}`].filter(Boolean).join(", "),
  policy: ({ status }) => (status === "done" ? { decision: "deny", reason: "Only a person closes a ticket: move it to in_review instead." } : "auto"),
  execute: ({ ticketId, ...change }) => tickets.change(ticketId, change),
});

export const commentOnTicket = defineAction({
  name: "comment_on_ticket",
  description: "Add a comment to the ticket, e.g. what you found or did.",
  input: z.object({ ticketId, body: z.string().min(1) }),
  target: ({ ticketId }) => `ticket:${ticketId}`,
  label: () => "Comment on the ticket",
  policy: "auto",
  execute: ({ ticketId, body }) => tickets.comment(ticketId, "Agent", body),
});
```

The dev server reloads the engine on save. Comment `@agent take this one`: the agent moves the ticket to *in progress*, comments, and moves it to *in review*, assigned back to you. The page updates as it works.

- `input` reuses `ticketChange`, the schema the API checks people's changes with, and `execute` calls the same save. People and the agent change a ticket through one door.
- `policy` is checked by the engine on every call, whatever the model tries. Here the agent may not close a ticket. `"propose"` would make a call wait for a person's approval.

## Next

- Use a real model: put a key in `examples/contract-review/.env` (see `.env.example` there) and restart. The mocked model only knows the requests above.
- Ready-made modules: `@agentos/kits` has tickets, documents and comment threads with their tools, triggers and instructions. The [contract-review demo](../contract-review) uses them.
- How runs, policies and approvals work: [the guide](../../docs/guide.md).
