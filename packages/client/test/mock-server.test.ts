import assert from "node:assert/strict";
import { test } from "node:test";
import { startMockServer } from "../src/worker/mock-server.js";

test("mock server: a finish refused twice is still a refusal when Hermes adds its loop warning", async (t) => {
  const { url, server } = await startMockServer();
  t.after(() => server.close());
  const refused = JSON.stringify({ error: 'Not finished: a new event arrived while you worked.\n\n### chat\n[{ "author": "You", "text": "@agent book a table for 4 people" }]' });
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
      tools: ["book_table", "post_message", "finish"].map((name) => ({ type: "function", function: { name } })),
      messages: [{ role: "system", content: "" }, ...finish("a", refused), ...finish("b", refused + warning)],
    }),
  });
  const body = (await res.json()) as { choices: { message: { tool_calls?: { function: { name: string } }[] } }[] };
  assert.equal(body.choices[0]!.message.tool_calls?.[0]?.function.name, "book_table", "the agent handles the new input instead of stopping");
});

test("mock server: a reminder the Claude Agent SDK adds to a tool's result is not read as part of it", async (t) => {
  const { url, server } = await startMockServer();
  t.after(() => server.close());
  const ask = async (extra: string) => {
    const res = await fetch(`${url}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "mock",
        tools: ["read_file", "create_file", "comment_on_ticket", "update_ticket", "finish"].map((name) => ({ name: `mcp__substation__${name}` })),
        messages: [
          { role: "user", content: '{ "id": "t_1", "title": "Summarise the customer feedback" }' },
          { role: "assistant", content: [{ type: "tool_use", id: "a", name: "mcp__substation__finish", input: {} }] },
          { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: `{"status":"done"}${extra}` }] },
        ],
      }),
    });
    const body = (await res.json()) as { content?: unknown };
    return { status: res.status, content: body.content };
  };
  const reminded = await ask("\n\n<system-reminder>\nMind the files you read.\n</system-reminder>\n");
  assert.equal(reminded.status, 200);
  assert.deepEqual(reminded, await ask(""));
});
