/**
 * The Vite plugin in a real dev server, on a throwaway app: the first time a
 * person tags @agent on a change nothing handles, agentos writes the starter
 * setup and the agent starts on that same change.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createServer } from "vite";
import { agentos } from "../src/vite.js";

async function until<T>(check: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await sleep(50);
  }
}

test("dev server: a person's @agent on a new kind of change writes the starter setup and starts the agent", async (t) => {
  const root = mkdtempSync(path.join(import.meta.dirname, ".app-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "agent"));
  mkdirSync(path.join(root, "server"));
  writeFileSync(path.join(root, "agent", "interactions.ts"), "export {};\n");
  writeFileSync(
    path.join(root, "agent", "engine.ts"),
    `import { createEngine, sqliteStorage } from "../../../src/index.js";
import * as defined from "./interactions.js";
export const engine = createEngine({ interactions: Object.values(defined), storage: sqliteStorage(${JSON.stringify(path.join(root, "agentos.db"))}) });
`,
  );
  writeFileSync(
    path.join(root, "server", "api.ts"),
    `import { appApi } from "../../../src/index.js";
export const api = appApi({ "GET /tickets/:id": ({ params }) => ({ id: params.id, title: "Login fails" }) });
`,
  );
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    server: { port: 0, host: "127.0.0.1" },
    plugins: [agentos({ engine: "./agent/engine.ts", api: "./server/api.ts" })],
  });
  t.after(() => server.close());
  await server.listen();
  const base = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;

  const res = await fetch(`${base}/agentos/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ artifact: "ticket:t_1", change: "commented", actor: { kind: "human", id: "u_sam" }, ref: "c_1", meta: { mentionsAgent: true } }),
  });
  assert.equal(res.status, 200);
  await until(() => existsSync(path.join(root, "agent", "ticket.ts")));
  assert.ok(existsSync(path.join(root, "agent", "tools.ts")));
  // The engine reloads with the new interaction and starts it on the change that was waiting.
  const runs = await until(async () => {
    const list = (await (await fetch(`${base}/agentos/runs?target=ticket:t_1`)).json()) as { interaction: string; status: string }[];
    return list.length ? list : undefined;
  });
  assert.deepEqual(runs.map((r) => [r.interaction, r.status]), [["ticket.commented", "queued"]]);
});
