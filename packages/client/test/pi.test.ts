import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { ContextPackage, ToolResult } from "@substation-ai/core";
import {
  fauxAssistantMessage,
  fauxToolCall,
  registerFauxProvider,
  type Context,
  type FauxResponseStep,
  type StreamOptions,
} from "@earendil-works/pi-ai";
import type { SubstationClient } from "../src/index.js";
import { runWithPi } from "../src/pi.js";
import { claimedRun, human } from "./setup.js";

const quiet = () => {};

/** A scripted model. `calls` counts model requests that were not already aborted. */
function scripted(t: TestContext, steps: ((context: Context) => ReturnType<typeof fauxAssistantMessage> | Promise<ReturnType<typeof fauxAssistantMessage>>)[]) {
  const faux = registerFauxProvider();
  t.after(() => faux.unregister());
  const counter = { calls: 0 };
  faux.setResponses(
    steps.map(
      (step): FauxResponseStep =>
        (context: Context, options: StreamOptions | undefined) => {
          if (!options?.signal?.aborted) counter.calls++;
          return step(context);
        },
    ),
  );
  return { model: faux.getModel(), counter };
}

const calls = (...c: ReturnType<typeof fauxToolCall>[]) => fauxAssistantMessage(c, { stopReason: "toolUse" });
const lastToolText = (context: Context) => {
  const m = [...context.messages].reverse().find((m) => m.role === "toolResult");
  return m?.role === "toolResult" ? m.content.map((c) => (c.type === "text" ? c.text : "")).join("") : "";
};

test("tool calls without an id get numbered keys, so each one runs", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  const { model } = scripted(t, [
    () => calls(fauxToolCall("report_progress", { message: "One" }, { id: "" }), fauxToolCall("report_progress", { message: "Two" }, { id: "" })),
    () => calls(fauxToolCall("finish", { outcome: "done", summary: "Did it." }, { id: "" })),
  ]);
  await runWithPi(pkg, client, { model, log: quiet });
  const { run, detail } = await engine.run(pkg.run.id);
  assert.equal(run.status, "done");
  assert.deepEqual(detail.filter((d) => d.kind === "progress").map((d) => d.kind === "progress" && d.message), ["One", "Two"]);
});

test("finish in a batch with other tools stops the agent: no further model call", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  const { model, counter } = scripted(t, [
    () => calls(fauxToolCall("report_progress", { message: "Replying" }), fauxToolCall("finish", { outcome: "done", summary: "Replied." })),
    () => calls(fauxToolCall("report_progress", { message: "Should not happen" })),
  ]);
  await runWithPi(pkg, client, { model, log: quiet });
  assert.equal(counter.calls, 1);
  assert.equal((await engine.run(pkg.run.id)).run.summary, "Replied.");
});

test("maxTurns: the agent is stopped and the run fails with a summary that says so", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  const loop = () => calls(fauxToolCall("report_progress", { message: "Still going" }));
  const { model, counter } = scripted(t, [loop, loop, loop, loop, loop]);
  await runWithPi(pkg, client, { model, maxTurns: 3, log: quiet });
  assert.equal(counter.calls, 3);
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "failed");
  assert.match(run.summary!, /Stopped after 3 model turns without calling finish\. Raise maxTurns/);
});

test("a run that ended (cancelled) stops the agent, and the harness does not call finish", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  const { model, counter } = scripted(t, [
    async () => {
      await engine.cancel(pkg.run.id, human);
      return calls(fauxToolCall("report_progress", { message: "Working" }));
    },
    () => calls(fauxToolCall("report_progress", { message: "Should not happen" })),
  ]);
  await runWithPi(pkg, client, { model, log: quiet });
  assert.equal(counter.calls, 1);
  const { run, detail } = await engine.run(pkg.run.id);
  assert.equal(run.status, "cancelled");
  assert.equal(run.summary, undefined);
  assert.deepEqual(detail.map((d) => d.kind), ["prompt"]);
});

test("ending without finish: done, with the model's last text as the summary", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  const { model } = scripted(t, [() => fauxAssistantMessage("Nothing to change: the clause already matches the playbook.")]);
  await runWithPi(pkg, client, { model, log: quiet });
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "done");
  assert.equal(run.summary, "Nothing to change: the clause already matches the playbook.");
});

test("output cut off at max tokens, or a model error: the run fails with the reason and the fix", async (t) => {
  const cases = [
    { message: fauxAssistantMessage("Half a sen", { stopReason: "length" }), summary: /cut off \(max tokens\).*Raise the model's maxTokens/ },
    {
      message: fauxAssistantMessage([], { stopReason: "error", errorMessage: "No API key for provider: anthropic" }),
      summary: /^Model error: No API key for provider: anthropic\. Check the model provider's API key/,
    },
  ];
  for (const c of cases) {
    const { engine, client, pkg } = await claimedRun(t);
    const { model } = scripted(t, [() => c.message]);
    await runWithPi(pkg, client, { model, log: quiet });
    const { run } = await engine.run(pkg.run.id);
    assert.equal(run.status, "failed");
    assert.match(run.summary!, c.summary);
  }
});

test("the harness's own finish is retried when the engine cannot be reached", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  let finishCalls = 0;
  const flaky: SubstationClient = {
    ...client,
    callTool: async (runId, tool, input, key) => {
      if (tool === "finish" && ++finishCalls === 1) throw new Error("Cannot reach the Substation engine");
      return client.callTool(runId, tool, input, key);
    },
  };
  const lines: string[] = [];
  const { model } = scripted(t, [() => fauxAssistantMessage("Done here.")]);
  await runWithPi(pkg, flaky, { model, log: (line) => lines.push(line) });
  assert.equal(finishCalls, 2);
  assert.match(lines.join("\n"), /could not end run .* retrying/);
  assert.equal((await engine.run(pkg.run.id)).run.status, "done");
});

test("when the engine stays unreachable, runWithPi logs it and still returns how the run ended", async (t) => {
  const { client, pkg } = await claimedRun(t);
  const down: SubstationClient = {
    ...client,
    callTool: async (runId, tool, input, key) => {
      if (tool === "finish") throw new Error("Cannot reach the Substation engine");
      return client.callTool(runId, tool, input, key);
    },
  };
  const lines: string[] = [];
  const { model } = scripted(t, [() => fauxAssistantMessage("Done here.")]);
  const end = await runWithPi(pkg, down, { model, log: (line) => lines.push(line) });
  assert.deepEqual(end, { outcome: "done", summary: "Done here." });
  assert.match(lines.join("\n"), /could not end run/);
});

test("a tool the run does not have reaches the engine, which records it, and the model sees the engine's answer", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  let seen = "";
  const { model } = scripted(t, [
    () => calls(fauxToolCall("delete_everything", { really: true })),
    (context) => {
      seen = lastToolText(context);
      return calls(fauxToolCall("finish", { outcome: "done", summary: "Stopped." }));
    },
  ]);
  await runWithPi(pkg, client, { model, log: quiet });
  assert.match(seen, /^Denied: Tool "delete_everything" is not available in "mention"\. Use one of: /);
  const { detail } = await engine.run(pkg.run.id);
  const call = detail.find((d) => d.kind === "tool_call" && d.tool === "delete_everything");
  assert.ok(call && call.kind === "tool_call");
  assert.deepEqual(call.input, { really: true });
  assert.equal(call.result.status, "denied");
});

test("asked, then a model error: the run ends needs_input and the answer starts a continuation", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  let toolText = "";
  const { model } = scripted(t, [
    () => calls(fauxToolCall("request_approval", { question: "Rewrite §7 or just flag it?", options: ["Rewrite", "Flag"] })),
    (context) => {
      toolText = lastToolText(context);
      return fauxAssistantMessage([], { stopReason: "error", errorMessage: "429 rate limited" });
    },
  ]);
  await runWithPi(pkg, client, { model, log: quiet });
  assert.match(toolText, /^Question sent\. Now call finish with outcome needs_input/);
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "needs_input");
  assert.match(run.summary!, /Waiting for an answer.*Model error: 429 rate limited/);
  const [approval] = await engine.approvals("comment:c1");
  await engine.answer(approval!.id, { choice: "Flag", by: human });
  const next = await client.claim();
  assert.equal(next?.continuation?.approval.answer?.choice, "Flag");
});

test("the abort signal stops the agent and ends the run failed", async (t) => {
  const { engine, client, pkg } = await claimedRun(t);
  const stop = new AbortController();
  const { model } = scripted(t, [
    () => {
      stop.abort();
      return calls(fauxToolCall("report_progress", { message: "Working" }));
    },
  ]);
  await runWithPi(pkg, client, { model, signal: stop.signal, log: quiet });
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "failed");
  assert.equal(run.summary, "Harness stopped before the run finished.");
});

test("the model sees the engine's prompt, tool descriptions and result text verbatim", async (t) => {
  const pkg: ContextPackage = {
    run: { id: "r_1", interaction: "mention", about: "comment:c1" },
    onBehalfOf: human,
    prompt: { system: "SYSTEM TEXT", user: "USER TEXT" },
    inputs: [],
    context: {},
    instructions: "",
    tools: [{ name: "edit", description: "Does edit. Engine note.", inputSchema: { type: "object", properties: {} }, policy: "propose" }],
  };
  const fake: SubstationClient = {
    claim: async () => null,
    requestApproval: async () => assert.fail("not used"),
    heartbeat: async () => ({ status: "running", active: true }),
    callTool: async (): Promise<ToolResult> => ({ status: "proposed", proposalId: "p_1", text: "ENGINE RESULT TEXT" }),
  };
  const seen: { system?: string; user?: string; description?: string; result?: string } = {};
  const { model } = scripted(t, [
    (context) => {
      seen.system = context.systemPrompt;
      seen.user = JSON.stringify(context.messages.at(-1));
      seen.description = context.tools?.[0]?.description;
      return calls(fauxToolCall("edit", {}));
    },
    (context) => {
      seen.result = JSON.stringify(context.messages.at(-1));
      return fauxAssistantMessage("ok");
    },
  ]);
  await runWithPi(pkg, fake, { model, log: quiet });
  assert.equal(seen.system, "SYSTEM TEXT");
  assert.match(seen.user ?? "", /USER TEXT/);
  assert.equal(seen.description, "Does edit. Engine note.");
  assert.match(seen.result ?? "", /ENGINE RESULT TEXT/);
});

test("new input mid-run: the model's own finish is refused with it, and the model handles it in the same run", async (t) => {
  const { engine, client, pkg, trigger } = await claimedRun(t, { midRun: true });
  const { model } = scripted(t, [
    async () => (await trigger("c2"), calls(fauxToolCall("finish", { outcome: "done", summary: "Answered c1." }, { id: "call_1" }))),
    (context) => {
      assert.match(lastToolText(context), /^Not finished: a new event arrived[\s\S]*comment:c2/);
      return calls(fauxToolCall("finish", { outcome: "done", summary: "Answered both." }, { id: "call_2" }));
    },
  ]);
  await runWithPi(pkg, client, { model, log: quiet });
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "done");
  assert.equal(run.summary, "Answered both.");
  assert.equal(run.inputs.length, 2);
});

test("new input mid-run: a model that stops without finish gets it as the next prompt", async (t) => {
  const { engine, client, pkg, trigger } = await claimedRun(t, { midRun: true });
  const { model } = scripted(t, [
    async () => (await trigger("c2"), fauxAssistantMessage("Answered c1.")),
    (context) => {
      const last = context.messages.at(-1);
      assert.equal(last?.role, "user");
      assert.match(JSON.stringify(last?.content), /Not finished: a new event arrived.*comment:c2/);
      return fauxAssistantMessage("Answered c2 too.");
    },
  ]);
  await runWithPi(pkg, client, { model, log: quiet });
  const { run } = await engine.run(pkg.run.id);
  assert.equal(run.status, "done");
  assert.equal(run.summary, "Answered c2 too.");
  assert.equal(run.inputs.length, 2);
});
