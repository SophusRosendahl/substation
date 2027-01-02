# Keeping your own server

Most apps do not need this page: an Express or Connect app is passed as `new Substation({ api: app })`, without its `listen()`, and `station.serve()` serves it with the page.

This is for a server that cannot use `station.serve()`, such as another framework's. Everything else in the [guide](guide.md) works the same.

The engine runs inside your app's process; harnesses reach it over HTTP.

```ts
// agent/engine.ts
import { createEngine, loadIntent, sqliteStorage, withIntent } from "@substation-ai/engine";
import * as defined from "./interactions.js";

const intent = loadIntent(new URL("./intent.yaml", import.meta.url)); // what the agent should do, by example
export const engine = createEngine({ interactions: withIntent(Object.values(defined), intent), storage: sqliteStorage("substation.db") });
```

```ts
// server.ts
import { createServer } from "node:http";
import { createHandler } from "@substation-ai/engine";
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
  meta: { mentionsAgent: mentionsAgent(note.text), target: `doc:${note.docId}` },
});
```

and start a worker with `SUBSTATION_URL=http://localhost:3000/substation`.

Before anyone else can reach the server, say who is calling, as in [Beyond localhost](guide.md#beyond-localhost): `createHandler(engine, { identify, token: process.env.SUBSTATION_TOKEN })`, with the same `SUBSTATION_TOKEN` for the worker.
