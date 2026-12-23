/**
 * AgentOS without a dev server: the starter it sets up for a person's @agent
 * on a change nothing handles, tools and interactions added while it runs,
 * and the checks on its options.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { defineAction, defineInteraction, defineResolver } from "@substation/core";
import { AgentOS } from "../src/os.js";
import { appApi } from "../src/app.js";

const sam = { kind: "human" as const, id: "u_sam", name: "Sam" };
const ticket = { id: "t_1", title: "Login fails on Safari", status: "todo" };

async function until<T>(check: () => T | Promise<T>, ms = 5_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await sleep(25);
  }
}

test("AgentOS: a person's @agent on a new kind of change gets a starter that reads the item through the app's API and offers the tools", async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), "substation-os-"));
  const api = appApi({ "GET /tickets/:id": ({ params }) => ({ ...ticket, id: params.id }) });
  const system = new AgentOS({ data, api });
  t.after(async () => (await system.stop(), rmSync(data, { recursive: true, force: true })));

  await system.record({ artifact: "ticket:t_1", change: "commented", actor: sam, meta: { mentionsAgent: true } });
  const starter = await until(() => system.interactions.find((i) => i.name === "ticket.commented"));
  assert.deepEqual(starter.actions, []);
  const run = await until(async () => (await system.runs("ticket:t_1"))[0]);
  assert.equal(run.status, "queued");

  // The worker's claim gets the ticket, read through GET /tickets/:id.
  const pkg = await system.engine.claim({ harness: "test" });
  assert.deepEqual((pkg?.context as Record<string, unknown>).ticket, ticket);

  // Tools given later: the starter offers them.
  const comment = defineAction({ name: "comment_on_ticket", description: "Comment.", input: z.object({ body: z.string() }), target: () => "ticket:t_1", policy: "auto", execute: () => ({}) });
  system.tools(comment);
  assert.deepEqual(system.interactions.find((i) => i.name === "ticket.commented")?.actions.map((a) => a.name), ["comment_on_ticket"]);

  // An interaction on the same change replaces the starter.
  const mine = defineInteraction({
    name: "ticket.mention",
    trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true },
    context: [defineResolver({ name: "ticket", resolve: () => ticket })],
    instructions: "Help with the ticket.",
    actions: [comment],
  });
  system.add(mine);
  assert.deepEqual(system.interactions.map((i) => i.name), ["ticket.mention"]);
});

test("AgentOS: options are checked, with the fix in the error", () => {
  assert.throws(() => new AgentOS({ harness: "langgraph" as never }), /Unknown harness "langgraph". Use one of: pi, claude-agent, hermes, nat/);
  assert.throws(() => new AgentOS({ model: "claude-sonnet-4-6" }), /needs its provider: "provider\/model-id"/);
  assert.throws(() => new AgentOS({ apiKey: "k" }), /say which model it is for/);
  assert.throws(() => new AgentOS({ model: "acme/x", apiKey: "k" }), /does not know where acme's key goes/);
});

test("AgentOS: shows its setup in a notebook, never the key", () => {
  const system = new AgentOS({ model: "anthropic/claude-sonnet-4-6", apiKey: "sk-secret", data: mkdtempSync(path.join(os.tmpdir(), "substation-os-")) });
  const shown = (system as unknown as Record<symbol, () => Record<string, string>>)[Symbol.for("Jupyter.display")]!();
  assert.match(shown["text/markdown"]!, /anthropic\/claude-sonnet-4-6/);
  assert.match(shown["text/markdown"]!, /API key \| set/);
  assert.doesNotMatch(JSON.stringify(shown), /sk-secret/);
});

test("AgentOS: the API's routes record into the OS serving it (ctx.os), and an API no OS serves says how to fix it", async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), "substation-os-"));
  const api = appApi({
    "POST /tickets/:id/comments": async ({ params, body, os }) => {
      const { text } = await body(z.object({ text: z.string() }));
      return os.record({ artifact: `ticket:${params.id}`, change: "commented", actor: sam, meta: { mentionsAgent: text.includes("@agent") } });
    },
  });
  await assert.rejects(api.request("POST", "/tickets/t_1/comments", { text: "hi" }), /not served by Substation yet.*new AgentOS\(\{ api \}\)/);
  const system = new AgentOS({ data, api });
  t.after(async () => (await system.stop(), rmSync(data, { recursive: true, force: true })));
  const event = (await api.request("POST", "/tickets/t_1/comments", { text: "hi" })) as { artifact: string; seq: number };
  assert.equal(event.artifact, "ticket:t_1");
  // add() builds a new engine; the API records into it.
  system.add();
  const next = (await api.request("POST", "/tickets/t_1/comments", { text: "again" })) as { seq: number };
  assert.ok(next.seq > event.seq);
});

test("AgentOS: harness and model default to SUBSTATION_HARNESS and SUBSTATION_MODEL", (t) => {
  const saved = { harness: process.env.SUBSTATION_HARNESS, model: process.env.SUBSTATION_MODEL };
  t.after(() => {
    for (const [key, value] of [["SUBSTATION_HARNESS", saved.harness], ["SUBSTATION_MODEL", saved.model]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.SUBSTATION_HARNESS = "hermes";
  process.env.SUBSTATION_MODEL = "mock";
  const fromEnv = new AgentOS({ data: mkdtempSync(path.join(os.tmpdir(), "substation-os-")) });
  assert.equal(fromEnv.harness, "hermes");
  assert.equal(fromEnv.model, "mock");
  delete process.env.SUBSTATION_HARNESS;
  delete process.env.SUBSTATION_MODEL;
  const plain = new AgentOS({ data: mkdtempSync(path.join(os.tmpdir(), "substation-os-")) });
  assert.equal(plain.harness, "pi");
  assert.equal(plain.model, undefined, "the worker picks: the first provider key in the app's .env, else the mock");
});

test("AgentOS: tools() while a tool call runs lets it finish, and the worker's retry does not run it again", async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), "substation-os-"));
  const api = appApi({ "GET /tickets/:id": ({ params }) => ({ ...ticket, id: params.id }) });
  let executed = 0;
  const slow = defineAction({
    name: "slow_tool",
    description: "Takes a while.",
    input: z.object({}),
    target: () => "ticket:t_1",
    policy: "auto",
    execute: async () => {
      executed++;
      await sleep(150);
      return { ok: true };
    },
  });
  const system = new AgentOS({ data, api, tools: [slow] });
  t.after(async () => (await system.stop(), rmSync(data, { recursive: true, force: true })));
  await system.record({ artifact: "ticket:t_1", change: "commented", actor: sam, meta: { mentionsAgent: true } });
  // Until the starter is set up and its run queued (the wait then times out: nothing works on it yet).
  await system.waitForAgent("ticket:t_1", 50).catch(() => undefined);
  const pkg = await system.engine.claim({ harness: "test" });
  assert.ok(pkg);

  const call = system.engine.callTool(pkg.run.id, "slow_tool", { input: {}, idempotencyKey: "k" });
  await sleep(30);
  const other = defineAction({ name: "other_tool", description: "Another.", input: z.object({}), target: () => "ticket:t_1", policy: "auto", execute: () => ({}) });
  system.tools(other);
  assert.equal((await call).status, "executed");
  // The same call again, as a worker retries it, now on the new engine.
  assert.equal((await system.engine.callTool(pkg.run.id, "slow_tool", { input: {}, idempotencyKey: "k" })).status, "executed");
  assert.equal(executed, 1);
});

test("AgentOS: waitForAgent sees the run of a starter that is still being set up", async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), "substation-os-"));
  const api = appApi({ "GET /tickets/:id": ({ params }) => ({ ...ticket, id: params.id }) });
  const system = new AgentOS({ data, api });
  t.after(async () => (await system.stop(), rmSync(data, { recursive: true, force: true })));
  await system.record({ artifact: "ticket:t_1", change: "commented", actor: sam, meta: { mentionsAgent: true } });
  // Until the starter is set up and its run queued (the wait then times out: nothing works on it yet).
  await system.waitForAgent("ticket:t_1", 50).catch(() => undefined);
  const first = await system.engine.claim({ harness: "test" });
  assert.ok(first);
  await system.engine.callTool(first.run.id, "finish", { input: { outcome: "done", summary: "first" }, idempotencyKey: "f" });
  assert.equal((await system.waitForAgent("ticket:t_1")).summary, "first");

  // A new kind of change: its starter is set up after record() returns.
  await system.record({ artifact: "ticket:t_1", change: "reopened", actor: sam, meta: { mentionsAgent: true } });
  await assert.rejects(system.waitForAgent("ticket:t_1", 200), /still working on ticket:t_1/, "it waits for the new run instead of returning the finished one");
});

test("AgentOS: no starters in production, or for a change that is not a plain word", async (t) => {
  const saved = process.env.NODE_ENV;
  t.after(() => (saved === undefined ? delete process.env.NODE_ENV : (process.env.NODE_ENV = saved)));
  const mention = (change: string) => ({ artifact: "ticket:t_1" as const, change, actor: sam, meta: { mentionsAgent: true } });

  process.env.NODE_ENV = "production";
  const live = new AgentOS({ data: mkdtempSync(path.join(os.tmpdir(), "substation-os-")) });
  t.after(() => live.stop());
  await live.record(mention("commented"));
  await sleep(50);
  assert.deepEqual(live.interactions, []);

  delete process.env.NODE_ENV;
  const dev = new AgentOS({ data: mkdtempSync(path.join(os.tmpdir(), "substation-os-")) });
  t.after(() => dev.stop());
  await dev.record(mention('x"+process.exit(1)+"'));
  await dev.record(mention("commented"));
  await until(() => dev.interactions.length);
  assert.deepEqual(dev.interactions.map((i) => i.name), ["ticket.commented"]);
});
