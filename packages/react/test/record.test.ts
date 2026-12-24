/**
 * People's changes recorded from the browser: SubstationBrowserClient.record
 * against a real engine over HTTP, with an engine that can be "down", and an
 * outbox in a fake storage that outlives a client (a reload).
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { defineInteraction, type LogEvent, type Principal } from "@substation-ai/core";
import { createEngine, createHandler, sqliteStorage } from "@substation-ai/engine";
import { SubstationBrowserClient } from "../src/client.js";

const sam: Principal = { kind: "human", id: "u_sam", name: "Sam" };

async function setup(t: TestContext) {
  const engine = createEngine({
    interactions: [defineInteraction({ name: "ticket.mention", trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true }, context: [], instructions: "", tools: [] })],
    storage: sqliteStorage(":memory:"),
  });
  const handler = createHandler(engine);
  const net = { down: false };
  const server = createServer((req, res) => (net.down ? void res.writeHead(502).end("Bad gateway") : void handler(req, res))).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const events: LogEvent[] = [];
  // Only the item's own changes, not the runs they start.
  const unsubscribe = engine.subscribe(["ticket:t_1"], (e) => e.artifact === "ticket:t_1" && events.push(e));
  const memory = new Map<string, string>();
  const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v) };
  const clients: SubstationBrowserClient[] = [];
  const client = () => {
    const c = new SubstationBrowserClient({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/substation`, user: sam, storage });
    clients.push(c);
    return c;
  };
  t.after(() => {
    clients.forEach((c) => c.close());
    unsubscribe();
    server.closeAllConnections();
    server.close();
    engine.close();
  });
  return { engine, net, events, client };
}

async function until<T>(check: () => T | Promise<T>, ms = 3000): Promise<Exclude<T, false | 0 | "" | null | undefined>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as Exclude<T, false | 0 | "" | null | undefined>;
    if (Date.now() > end) throw new Error("timed out");
    await sleep(20);
  }
}

test("record: the person's change is in the log as theirs, and wakes the agent", async (t) => {
  const { engine, events, client } = await setup(t);
  const event = await client().record({ artifact: "ticket:t_1", change: "commented", meta: { mentionsAgent: true }, ref: "c_1" });
  assert.equal(event?.artifact, "ticket:t_1");
  assert.equal(event?.change, "commented");
  assert.deepEqual(event?.actor, sam);
  assert.equal(event?.ref, "c_1");
  assert.equal(events.length, 1);
  const [run] = await engine.runs("ticket:t_1");
  assert.equal(run?.interaction, "ticket.mention");
});

test("record: a change made while the engine is down waits, survives a reload and is recorded once", async (t) => {
  const { net, events, client } = await setup(t);
  net.down = true;
  const first = client();
  assert.equal(await first.record({ artifact: "ticket:t_1", change: "commented" }), undefined);
  assert.equal(first.pendingChanges().length, 1);
  first.close(); // the tab closes before a retry

  net.down = false;
  const reloaded = client();
  await until(() => reloaded.pendingChanges().length === 0);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0]?.actor, sam);
});

test("record: a retry of a change that did reach the engine does not record it twice", async (t) => {
  const { events, client } = await setup(t);
  const c = client();
  await c.record({ artifact: "ticket:t_1", change: "commented" });
  const pending = { artifact: "ticket:t_1", change: "commented", actor: sam, idempotencyKey: "k_1" };
  // Two tabs send the same queued change.
  const storageKey = (c as unknown as { outboxKey(): string }).outboxKey();
  const tabs = [client(), client()];
  for (const tab of tabs) (tab as unknown as { storage: Storage }).storage.setItem(storageKey, JSON.stringify([pending]));
  await Promise.all(tabs.map((tab) => (tab as unknown as { flush(): Promise<void> }).flush()));
  assert.equal(events.length, 2);
});

test("record: a change the engine refuses is dropped, and the error says what to fix", async (t) => {
  const { events, client } = await setup(t);
  const c = client();
  await assert.rejects(c.record({ artifact: "ticket:t_1", change: "commented", meta: { note: "x".repeat(300) } }), /200/);
  assert.equal(c.pendingChanges().length, 0);
  assert.equal(events.length, 0);
  await assert.rejects(c.record({ artifact: "ticket t_1" as never, change: "commented" }), /type:id/);
  await assert.rejects(c.record({ artifact: "ticket:t_1", change: "Commented!" }), /snake_case/);
});
