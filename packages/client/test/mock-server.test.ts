import assert from "node:assert/strict";
import { test } from "node:test";
import { startMockServer } from "../src/worker/mock-server.js";

test("mock server: a finish refused twice is still a refusal when Hermes adds its loop warning", async (t) => {
  const { url, server } = await startMockServer();
  t.after(() => server.close());
  const refused = JSON.stringify({ error: 'Not finished: a new event arrived while you worked.\n\n### guest\n{\n  "id": "g1",\n  "name": "Ada",\n  "from": "Oslo"\n}' });
  const warning = "\n\n[Tool loop warning: repeated_exact_failure_warning; count=2; finish has failed 2 times with identical arguments.]";
  const finish = (id: string, content: string) => [
    { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: "finish", arguments: "{}" } }] },
    { role: "tool", tool_call_id: id, content },
  ];
  const res = await fetch(`${url}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "mock",
      tools: ["say_hello", "finish"].map((name) => ({ type: "function", function: { name } })),
      messages: [{ role: "system", content: "" }, ...finish("a", refused), ...finish("b", refused + warning)],
    }),
  });
  const body = (await res.json()) as { choices: { message: { tool_calls?: { function: { name: string } }[] } }[] };
  assert.equal(body.choices[0]!.message.tool_calls?.[0]?.function.name, "say_hello", "the agent handles the new input instead of stopping");
});
