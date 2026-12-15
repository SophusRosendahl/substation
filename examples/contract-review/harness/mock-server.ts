/**
 * The mocked model as an HTTP server speaking the Anthropic Messages API, for
 * harnesses that call a model over HTTP (the Claude Agent SDK). Serves the
 * scenarios in `script.ts`, as `mock.ts` does for Pi. Only what a harness
 * needs: POST /v1/messages (streamed or not) and /v1/messages/count_tokens.
 *
 * Tool names: the Claude Agent SDK shows agentos tools as `mcp__agentos__<name>`
 * and asks the user with its own AskUserQuestion, so the server maps both ways.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mockDelayMs } from "./mock.js";
import { scriptedStep, type ToolCall, type ToolOutcome } from "./script.js";

const PREFIX = "mcp__agentos__";
const ASK = "AskUserQuestion";

type Block = { type: string; [key: string]: unknown };
interface MessagesRequest {
  model: string;
  stream?: boolean;
  system?: string | Block[];
  tools?: { name: string }[];
  messages: { role: "user" | "assistant"; content: string | Block[] }[];
}

/** A harness's tool name -> the agentos name the script uses. */
const toAgentos = (name: string) => (name === ASK ? "request_approval" : name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name);

function toToolUse(call: ToolCall, id: string): Block {
  if (call.name === "request_approval") {
    const options = (call.args.options as string[] | undefined) ?? [];
    return {
      type: "tool_use",
      id,
      name: ASK,
      input: { questions: [{ question: call.args.question, header: "Question", multiSelect: false, options: options.map((label) => ({ label, description: label })) }] },
    };
  }
  return { type: "tool_use", id, name: PREFIX + call.name, input: call.args };
}

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((c: Block) => (c.type === "text" ? String(c.text) : "")).join("") : "";

/** The script's view of a Messages API request. */
function step(req: MessagesRequest): Block[] {
  const tools = (req.tools ?? []).map((t) => t.name);
  // Requests without the agentos tools (e.g. a harness's own housekeeping) get plain text.
  if (!tools.some((t) => t.startsWith(PREFIX))) return [{ type: "text", text: "OK" }];
  const names = new Map<string, string>();
  const results: ToolOutcome[] = [];
  for (const m of req.messages) {
    if (typeof m.content === "string") continue;
    for (const b of m.content) {
      if (b.type === "tool_use") names.set(String(b.id), toAgentos(String(b.name)));
      if (b.type === "tool_result") results.push({ name: names.get(String(b.tool_use_id)) ?? "unknown", text: textOf(b.content), isError: b.is_error === true });
    }
  }
  // A real model stops after finish succeeds; the script would repeat it.
  const last = results.at(-1);
  if (last?.name === "finish" && !last.isError) return [{ type: "text", text: "Done." }];
  const systemPrompt = typeof req.system === "string" ? req.system : (req.system ?? []).map((b) => String(b.text ?? "")).join("\n");
  const turn = req.messages.filter((m) => m.role === "assistant").length;
  const calls = scriptedStep({ systemPrompt, tools: tools.map(toAgentos), turn, results });
  return calls.map((c, i) => toToolUse(c, `toolu_mock_${turn}_${i}_${Math.random().toString(36).slice(2, 8)}`));
}

/** Starts the server on a free local port; returns its base URL (for ANTHROPIC_BASE_URL). */
export async function startMockServer(): Promise<{ url: string; server: Server }> {
  const delayMs = mockDelayMs();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.method !== "POST" || !req.url?.startsWith("/v1/messages")) {
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: `The mocked model serves POST /v1/messages only, not ${req.method} ${req.url}.` } }));
      return;
    }
    const request = JSON.parse(body || "{}") as MessagesRequest;
    if (req.url.startsWith("/v1/messages/count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 100 }));
      return;
    }
    const content = step(request);
    if (delayMs > 0 && content.some((b) => b.type === "tool_use")) await new Promise((r) => setTimeout(r, delayMs));
    const stopReason = content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn";
    const message = { id: `msg_mock_${Date.now()}`, type: "message", role: "assistant", model: request.model, content: [] as Block[], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 10 } };
    if (!request.stream) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...message, content, stop_reason: stopReason }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("message_start", { message });
    content.forEach((block, index) => {
      if (block.type === "tool_use") {
        send("content_block_start", { index, content_block: { ...block, input: {} } });
        send("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
      } else {
        send("content_block_start", { index, content_block: { type: "text", text: "" } });
        send("content_block_delta", { index, delta: { type: "text_delta", text: block.text } });
      }
      send("content_block_stop", { index });
    });
    send("message_delta", { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 10 } });
    send("message_stop", {});
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}
