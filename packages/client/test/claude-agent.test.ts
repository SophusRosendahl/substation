/**
 * The Claude Agent SDK adapter against a fake model: a local server speaking
 * the Anthropic Messages API, so Claude Code itself runs, only the model is
 * scripted.
 */
import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { CLAUDE_ASK, runWithClaudeAgent } from "../src/claude-agent.js";
import { claimedRun } from "./setup.js";

const quiet = () => {};
type Block = Record<string, unknown> & { type: string };
type Req = { tools?: { name: string; input_schema?: Record<string, unknown> }[]; messages: { role: string; content: string | Block[] }[] };

/** A fake model. `steps[i]` answers the i-th request that offers the Substation tools. */
async function fakeModel(t: TestContext, steps: ((req: Req) => Block[] | Promise<Block[]>)[]) {
  const seen: { headers: IncomingHttpHeaders; body: Req }[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}") as Req;
    const main = body.tools?.some((x) => x.name.startsWith("mcp__substation__"));
    if (main) seen.push({ headers: req.headers, body });
    const content = main ? await (steps[seen.length - 1] ?? (() => [{ type: "text", text: "Nothing more." }]))(body) : [{ type: "text", text: "OK" }];
    const stop = content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn";
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("message_start", { message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    content.forEach((b, index) => {
      if (b.type === "tool_use") {
        send("content_block_start", { index, content_block: { ...b, input: {} } });
        send("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
      } else {
        send("content_block_start", { index, content_block: { type: "text", text: "" } });
        send("content_block_delta", { index, delta: { type: "text_delta", text: b.text } });
      }
      send("content_block_stop", { index });
    });
    send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
    send("message_stop", {});
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

let n = 0;
const use = (tool: string, input: object): Block => ({ type: "tool_use", id: `toolu_${++n}`, name: tool.startsWith("Ask") ? tool : `mcp__substation__${tool}`, input });
const lastResult = (req: Req) => {
  const blocks = req.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content)).filter((b) => b.type === "tool_result");
  const c = blocks.at(-1)?.content;
  return typeof c === "string" ? c : Array.isArray(c) ? c.map((x: Block) => String(x.text ?? "")).join("") : "";
};

test("tool calls go through the engine, and finish ends the run", async (t) => {
  const { engine, client, pkg } = await claimedRun(t, { ask: CLAUDE_ASK });
  const model = await fakeModel(t, [
    () => [use("report_progress", { message: "Working" })],
    () => [use("finish", { outcome: "done", summary: "Did it." })],
    () => [use("report_progress", { message: "Should not happen" })],
  ]);
  const keys: string[] = [];
  const callTool = client.callTool.bind(client);
  client.callTool = (runId, tool, input, key, ...rest) => (keys.push(key), callTool(runId, tool, input, key, ...rest));
  await runWithClaudeAgent(pkg, client, { model: "claude-opus-5-5", env: { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "k" }, log: quiet });
  assert.ok(keys.length === 2 && keys.every((k) => /^toolu_\d+$/.test(k)), `idempotency keys are the model's tool-use ids: ${keys.join(", ")}`);
  const { run, detail } = await engine.run(pkg.run.id);
  assert.equal(run.status, "done");
  assert.equal(run.summary, "Did it.");
  assert.deepEqual(detail.filter((d) => d.kind === "progress").map((d) => d.kind === "progress" && d.message), ["Working"]);
  // request_approval is replaced by the native hook; the model sees the rest under the MCP prefix.
  const tools = model.seen[0]!.body.tools!.map((x) => x.name);
  assert.ok(tools.includes("mcp__substation__finish") && tools.includes("AskUserQuestion"));
  assert.ok(!tools.includes("mcp__substation__request_approval"));
});

test("the model sees the engine's schema, and the engine validates the input", async (t) => {
  const { engine, client, pkg } = await claimedRun(t, { ask: CLAUDE_ASK });
  const model = await fakeModel(t, [
    () => [use("finish", { outcome: "maybe", summary: "x", extra: 1 })],
    (req) => [use("finish", { outcome: "done", summary: lastResult(req) })],
  ]);
  await runWithClaudeAgent(pkg, client, { model: "claude-opus-5-5", env: { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "k" }, log: quiet });
  const finish = model.seen[0]!.body.tools!.find((x) => x.name === "mcp__substation__finish")!;
  const spec = pkg.tools.find((x) => x.name === "finish")!.inputSchema as Record<string, unknown>;
  assert.deepEqual(finish.input_schema?.properties, spec.properties);
  assert.deepEqual(finish.input_schema?.required, spec.required);
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "done");
  assert.match(run.summary ?? "", /^Invalid input for finish: outcome/, `the engine's validation error reached the model: ${run.summary}`);
});

test("Claude Code gets only the key it is given, never this process's credentials", async (t) => {
  const { client, pkg } = await claimedRun(t, { ask: CLAUDE_ASK });
  const saved = { key: process.env.ANTHROPIC_API_KEY, oauth: process.env.CLAUDE_CODE_OAUTH_TOKEN };
  process.env.ANTHROPIC_API_KEY = "host-key";
  process.env.CLAUDE_CODE_OAUTH_TOKEN = "host-oauth";
  t.after(() => {
    for (const [k, v] of [["ANTHROPIC_API_KEY", saved.key], ["CLAUDE_CODE_OAUTH_TOKEN", saved.oauth]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  const model = await fakeModel(t, [() => [use("finish", { outcome: "done", summary: "ok" })]]);
  await runWithClaudeAgent(pkg, client, { model: "claude-opus-5-5", env: { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "given-key" }, log: quiet });
  const headers = model.seen[0]!.headers;
  assert.equal(headers["x-api-key"], "given-key");
  assert.ok(!JSON.stringify(headers).includes("host-"));
});

test("AskUserQuestion asks through the engine and the same run carries on with the answer", async (t) => {
  const { engine, client, pkg } = await claimedRun(t, { ask: CLAUDE_ASK });
  const model = await fakeModel(t, [
    () => [use("AskUserQuestion", { questions: [{ question: "Rewrite or flag?", header: "Approach", multiSelect: false, options: [{ label: "Rewrite", description: "Edit both" }, { label: "Flag", description: "Only flag" }] }] })],
    (req) => [use("finish", { outcome: "done", summary: `Answer seen: ${/Flag/.test(lastResult(req))}` })],
  ]);
  const running = runWithClaudeAgent(pkg, client, { model: "claude-opus-5-5", env: { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "k" }, log: quiet });
  let approval;
  for (let i = 0; i < 100 && !approval; i++) {
    approval = (await engine.approvals(pkg.run.about)).find((a) => a.status === "pending");
    if (!approval) await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(approval, "the question reached the engine");
  assert.deepEqual(approval.options, ["Rewrite", "Flag"]);
  assert.equal((await engine.run(pkg.run.id)).run.status, "awaiting_approval");
  await engine.answer(approval.id, { choice: "Flag", by: { kind: "human", id: "u1" } });
  await running;
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "done");
  assert.equal(run.summary, "Answer seen: true");
});

test("a question nobody answers in time ends the run needs_input", async (t) => {
  const { engine, client, pkg } = await claimedRun(t, { ask: CLAUDE_ASK });
  const model = await fakeModel(t, [() => [use("AskUserQuestion", { questions: [{ question: "Go ahead?", header: "Go", multiSelect: false, options: [{ label: "Yes", description: "y" }, { label: "No", description: "n" }] }] })]]);
  await runWithClaudeAgent(pkg, client, { model: "claude-opus-5-5", env: { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "k" }, approvalTimeoutMs: 300, log: quiet });
  assert.equal((await engine.run(pkg.run.id)).run.status, "needs_input");
});

test("a model that stops without finish ends the run done with its last text", async (t) => {
  const { engine, client, pkg } = await claimedRun(t, { ask: CLAUDE_ASK });
  const model = await fakeModel(t, [() => [{ type: "text", text: "All good, nothing to change." }]]);
  await runWithClaudeAgent(pkg, client, { model: "claude-opus-5-5", env: { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "k" }, log: quiet });
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "done");
  assert.equal(run.summary, "All good, nothing to change.");
});

test("new input mid-run: the model's own finish is refused with it, and the model handles it in the same run", async (t) => {
  const { engine, client, pkg, trigger } = await claimedRun(t, { ask: CLAUDE_ASK, midRun: true });
  const model = await fakeModel(t, [
    async () => (await trigger("c2"), [use("finish", { outcome: "done", summary: "Answered c1." })]),
    (req) => {
      assert.match(lastResult(req), /^Not finished: a new event arrived[\s\S]*comment:c2/);
      return [use("finish", { outcome: "done", summary: "Answered both." })];
    },
  ]);
  await runWithClaudeAgent(pkg, client, { model: "claude-opus-5-5", env: { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "k" }, log: quiet });
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "done");
  assert.equal(run.summary, "Answered both.");
  assert.equal(run.inputs.length, 2);
});

test("new input mid-run: a model that stops without finish gets it as the next user message, in the same session", async (t) => {
  const { engine, client, pkg, trigger } = await claimedRun(t, { ask: CLAUDE_ASK, midRun: true });
  const model = await fakeModel(t, [
    async () => (await trigger("c2"), [{ type: "text", text: "Answered c1." }]),
    (req) => {
      const texts = req.messages.filter((m) => m.role === "user").map((m) => (typeof m.content === "string" ? m.content : m.content.map((b) => String(b.text ?? "")).join("")));
      assert.match(texts.at(-1) ?? "", /Not finished: a new event arrived[\s\S]*comment:c2/);
      assert.ok(req.messages.some((m) => m.role === "assistant"), "the earlier turn is still in the conversation");
      return [{ type: "text", text: "Answered c2 too." }];
    },
  ]);
  await runWithClaudeAgent(pkg, client, { model: "claude-opus-5-5", env: { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "k" }, log: quiet });
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "done");
  assert.equal(run.summary, "Answered c2 too.");
  assert.equal(run.inputs.length, 2);
});
