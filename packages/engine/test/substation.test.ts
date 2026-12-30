/** Substation without a dev server: the interactions it runs, what its API records, waitForAgent, and the checks on its options. */
import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { defineTool, defineInteraction, defineResolver } from "@substation-ai/core";
import { Substation } from "../src/substation.js";
import { appApi } from "../src/app.js";

const sam = { kind: "human" as const, id: "u_sam", name: "Sam" };
const ticket = { id: "t_1", title: "Login fails on Safari", status: "todo" };

test("Substation: runs the interactions it was given, and waitForAgent returns the newest run once nothing is working", async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), "substation-os-"));
  const comment = defineTool({ name: "comment_on_ticket", description: "Comment.", input: z.object({ body: z.string() }), target: () => "ticket:t_1", policy: "auto", execute: () => ({}) });
  const mention = defineInteraction({
    name: "ticket.mention",
    trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true },
    context: [defineResolver({ name: "ticket", resolve: () => ticket })],
    instructions: "Help with the ticket.",
    tools: [comment],
  });
  const system = new Substation({ data, interactions: [mention] });
  t.after(async () => (await system.stop(), rmSync(data, { recursive: true, force: true })));
  assert.deepEqual(system.interactions.map((i) => i.name), ["ticket.mention"]);

  // A change no interaction is on starts nothing.
  await system.record({ artifact: "ticket:t_1", change: "reopened", actor: sam, meta: { mentionsAgent: true } });
  assert.deepEqual(await system.runs("ticket:t_1"), []);

  await system.record({ artifact: "ticket:t_1", change: "commented", actor: sam, meta: { mentionsAgent: true } });
  await assert.rejects(system.waitForAgent("ticket:t_1", 100), /still working on ticket:t_1/);
  const pkg = await system.engine.claim({ harness: "test" });
  assert.deepEqual((pkg?.context as Record<string, unknown>).ticket, ticket);
  await system.engine.callTool(pkg!.run.id, "finish", { input: { outcome: "done", summary: "first" }, idempotencyKey: "f" });
  assert.equal((await system.waitForAgent("ticket:t_1")).summary, "first");
});

test("Substation: options are checked, with the fix in the error", () => {
  assert.throws(() => new Substation({ harness: "langgraph" as never }), /Unknown harness "langgraph". Use one of: pi, claude-agent, hermes, nat/);
  assert.throws(() => new Substation({ model: "claude-sonnet-4-6" }), /needs its provider: "provider\/model-id"/);
  assert.throws(() => new Substation({ apiKey: "k" }), /say which model it is for/);
  assert.throws(() => new Substation({ model: "acme/x", apiKey: "k" }), /does not know where acme's key goes/);
});

test("Substation: shows its setup in a notebook, never the key", () => {
  const system = new Substation({ model: "anthropic/claude-sonnet-4-6", apiKey: "sk-secret", data: mkdtempSync(path.join(os.tmpdir(), "substation-os-")) });
  const shown = (system as unknown as Record<symbol, () => Record<string, string>>)[Symbol.for("Jupyter.display")]!();
  assert.match(shown["text/markdown"]!, /anthropic\/claude-sonnet-4-6/);
  assert.match(shown["text/markdown"]!, /API key \| set/);
  assert.doesNotMatch(JSON.stringify(shown), /sk-secret/);
});

test("Substation: the API's routes record into the Substation serving it (ctx.station), and an API no Substation serves says how to fix it", async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), "substation-os-"));
  const api = appApi({
    "POST /tickets/:id/comments": async ({ params, body, station }) => {
      const { text } = await body(z.object({ text: z.string() }));
      return station.record({ artifact: `ticket:${params.id}`, change: "commented", actor: sam, meta: { mentionsAgent: text.includes("@agent") } });
    },
  });
  await assert.rejects(api.request("POST", "/tickets/t_1/comments", { text: "hi" }), /not served by Substation yet.*new Substation\(\{ api \}\)/);
  const system = new Substation({ data, api });
  t.after(async () => (await system.stop(), rmSync(data, { recursive: true, force: true })));
  const event = (await api.request("POST", "/tickets/t_1/comments", { text: "hi" })) as { artifact: string; seq: number };
  assert.equal(event.artifact, "ticket:t_1");
});

test("Substation: harness and model default to SUBSTATION_HARNESS and SUBSTATION_MODEL", (t) => {
  const saved = { harness: process.env.SUBSTATION_HARNESS, model: process.env.SUBSTATION_MODEL };
  t.after(() => {
    for (const [key, value] of [["SUBSTATION_HARNESS", saved.harness], ["SUBSTATION_MODEL", saved.model]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.SUBSTATION_HARNESS = "hermes";
  process.env.SUBSTATION_MODEL = "mock";
  const fromEnv = new Substation({ data: mkdtempSync(path.join(os.tmpdir(), "substation-os-")) });
  assert.equal(fromEnv.harness, "hermes");
  assert.equal(fromEnv.model, "mock");
  delete process.env.SUBSTATION_HARNESS;
  delete process.env.SUBSTATION_MODEL;
  const plain = new Substation({ data: mkdtempSync(path.join(os.tmpdir(), "substation-os-")) });
  assert.equal(plain.harness, "pi");
  assert.equal(plain.model, undefined, "the worker picks: the first provider key in the app's .env, else the mock");
});

test("Substation: serves the server an app already has beside the engine, as Express calls it", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  const data = mkdtempSync(path.join(os.tmpdir(), "substation-os-"));
  const worker = process.env.SUBSTATION_WORKER;
  process.env.SUBSTATION_WORKER = "off";
  const app = (req: IncomingMessage, res: ServerResponse, next?: (err?: unknown) => void) => {
    if (req.url === "/api/orders") return res.end("orders");
    if (req.url === "/api/broken") return next?.(new Error("a secret detail"));
    next?.();
  };
  const station = new Substation({ data, api: app });
  t.after(async () => {
    if (worker === undefined) delete process.env.SUBSTATION_WORKER;
    else process.env.SUBSTATION_WORKER = worker;
    await station.stop();
    rmSync(data, { recursive: true, force: true });
  });
  await station.serve({ port: 5391 });
  const get = async (route: string) => {
    const res = await fetch(`${station.url}${route}`);
    return [res.status, await res.text()] as const;
  };
  assert.deepEqual(await get("/api/orders"), [200, "orders"]);
  assert.deepEqual(await get("/substation/runs?target=order:o_1"), [200, "[]"]);
  assert.equal((await get("/nothing"))[0], 404);
  const [status, body] = await get("/api/broken");
  assert.equal(status, 500);
  assert.doesNotMatch(body, /secret/);
});

test("Substation: with identify, the worker it starts still gets its runs, and strangers get nothing", { timeout: 40_000 }, async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), "substation-os-"));
  const mention = defineInteraction({ name: "ticket.mention", trigger: { on: "ticket.commented" }, context: [], instructions: "Help.", tools: [] });
  const station = new Substation({ data, interactions: [mention], harness: "pi", model: "mock", identify: () => undefined });
  t.after(async () => (await station.stop(), rmSync(data, { recursive: true, force: true })));
  await station.serve({ port: 5196 });
  assert.equal((await fetch("http://localhost:5196/substation/runs?target=ticket:t_1")).status, 401);
  await station.record({ artifact: "ticket:t_1", change: "commented", actor: sam });
  assert.equal((await station.waitForAgent("ticket:t_1", 30_000)).status, "done");
});
