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
import { defineAction, defineInteraction, defineResolver } from "@agentos/core";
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
  const data = mkdtempSync(path.join(os.tmpdir(), "agentos-os-"));
  const api = appApi({ "GET /tickets/:id": ({ params }) => ({ ...ticket, id: params.id }) });
  const agentos = new AgentOS({ data, api });
  t.after(async () => (await agentos.stop(), rmSync(data, { recursive: true, force: true })));

  await agentos.record({ artifact: "ticket:t_1", change: "commented", actor: sam, meta: { mentionsAgent: true } });
  const starter = await until(() => agentos.interactions.find((i) => i.name === "ticket.commented"));
  assert.deepEqual(starter.actions, []);
  const run = await until(async () => (await agentos.runs("ticket:t_1"))[0]);
  assert.equal(run.status, "queued");

  // The worker's claim gets the ticket, read through GET /tickets/:id.
  const pkg = await agentos.engine.claim({ harness: "test" });
  assert.deepEqual((pkg?.context as Record<string, unknown>).ticket, ticket);

  // Tools given later: the starter offers them.
  const comment = defineAction({ name: "comment_on_ticket", description: "Comment.", input: z.object({ body: z.string() }), target: () => "ticket:t_1", policy: "auto", execute: () => ({}) });
  agentos.tools(comment);
  assert.deepEqual(agentos.interactions.find((i) => i.name === "ticket.commented")?.actions.map((a) => a.name), ["comment_on_ticket"]);

  // An interaction on the same change replaces the starter.
  const mine = defineInteraction({
    name: "ticket.mention",
    trigger: { on: "ticket.commented", when: (e) => e.meta?.mentionsAgent === true },
    context: [defineResolver({ name: "ticket", resolve: () => ticket })],
    instructions: "Help with the ticket.",
    actions: [comment],
  });
  agentos.add(mine);
  assert.deepEqual(agentos.interactions.map((i) => i.name), ["ticket.mention"]);
});

test("AgentOS: options are checked, with the fix in the error", () => {
  assert.throws(() => new AgentOS({ harness: "langgraph" as never }), /Unknown harness "langgraph". Use one of: pi, claude-agent, hermes, nat/);
  assert.throws(() => new AgentOS({ model: "claude-sonnet-4-6" }), /needs its provider: "provider\/model-id"/);
  assert.throws(() => new AgentOS({ apiKey: "k" }), /say which model it is for/);
  assert.throws(() => new AgentOS({ model: "acme/x", apiKey: "k" }), /does not know where acme's key goes/);
});

test("AgentOS: shows its setup in a notebook, never the key", () => {
  const agentos = new AgentOS({ model: "anthropic/claude-sonnet-4-6", apiKey: "sk-secret", data: mkdtempSync(path.join(os.tmpdir(), "agentos-os-")) });
  const shown = (agentos as unknown as Record<symbol, () => Record<string, string>>)[Symbol.for("Jupyter.display")]!();
  assert.match(shown["text/markdown"]!, /anthropic\/claude-sonnet-4-6/);
  assert.match(shown["text/markdown"]!, /API key \| set/);
  assert.doesNotMatch(JSON.stringify(shown), /sk-secret/);
});
