/** A real engine over HTTP on a free port, closed when the test ends. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { defineInteraction } from "@substation-ai/core";
import { createEngine, createHandler, sqliteStorage } from "@substation-ai/engine";
import { createClient } from "../src/index.js";

export const human = { kind: "human", id: "u1", name: "Sam" } as const;

/** With `midRun`, the client claims with midRun and every comment belongs to one thread (one group). */
export async function startEngine(t: TestContext, { runTimeoutMs, ...options }: { ask?: string; runTimeoutMs?: number; midRun?: boolean } = {}) {
  const engine = createEngine({
    ...(runTimeoutMs ? { runTimeoutMs, log: () => {} } : {}),
    interactions: [
      defineInteraction({
        name: "mention",
        trigger: { on: "comment.created", ...(options.midRun ? { group: () => "thread:t1" as const } : {}) },
        context: [],
        instructions: "Help the user.",
        tools: [],
      }),
    ],
    storage: sqliteStorage(":memory:"),
    claimWaitMs: 50,
  });
  const server = createServer(createHandler(engine)).listen(0);
  await new Promise((r) => server.once("listening", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    engine.close();
  });
  const url = `http://localhost:${(server.address() as AddressInfo).port}/substation`;
  const client = createClient({ url, harness: "test", ...options });
  /** Records a comment, which queues one run. */
  const trigger = (id = "c1") => engine.record({ artifact: `comment:${id}`, change: "created", actor: human });
  return { engine, client, url, trigger };
}

/** Starts an engine and claims one run. */
export async function claimedRun(t: TestContext, options: { ask?: string; midRun?: boolean } = {}) {
  const setup = await startEngine(t, options);
  await setup.trigger();
  const pkg = (await setup.client.claim())!;
  return { ...setup, pkg };
}
