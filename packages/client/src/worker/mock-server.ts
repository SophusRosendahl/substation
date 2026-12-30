/**
 * The mocked model as an HTTP server, for harnesses that call a model over
 * HTTP. Serves the scenarios in `script.ts`, as `mock.ts` does for Pi, in two
 * dialects:
 * - the Anthropic Messages API (the Claude Agent SDK): POST /v1/messages
 *   (streamed or not) and /v1/messages/count_tokens. The SDK shows Substation
 *   tools as `mcp__substation__<name>` and asks with AskUserQuestion;
 * - the OpenAI Chat Completions API (Hermes): POST /v1/chat/completions
 *   (streamed or not). Tools keep their names; Hermes asks with `clarify`, the
 *   NeMo Agent Toolkit with the engine's `request_approval`.
 * The server maps both back to Substation names for the script.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mockDelayMs } from "./mock.js";
import { scriptedStep, type ToolCall, type ToolOutcome } from "./script.js";

const PREFIX = "mcp__substation__";
const ASK = "AskUserQuestion";

type Block = { type: string; [key: string]: unknown };
interface MessagesRequest {
  model: string;
  stream?: boolean;
  system?: string | Block[];
  tools?: { name: string; input_schema?: Record<string, unknown> }[];
  messages: { role: "user" | "assistant"; content: string | Block[] }[];
}

/** A harness's tool name -> the Substation name the script uses. */
const toSubstation = (name: string) => (name === ASK ? "request_approval" : name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name);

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

/** What the person's side of the conversation says: the events the run handles. */
const userText = (messages: { role: string; content?: unknown }[]) => messages.filter((m) => m.role === "user").map((m) => textOf(m.content)).join("\n");

/** The Claude Agent SDK adds reminders to a tool's result for some models; the script reads the result alone. */
const REMINDER = /\s*<system-reminder>[\s\S]*?<\/system-reminder>\s*/g;

/** The script's view of a Messages API request. */
function step(req: MessagesRequest): Block[] {
  const tools = (req.tools ?? []).map((t) => t.name);
  // Requests without the Substation tools (e.g. a harness's own housekeeping) get plain text.
  if (!tools.some((t) => t.startsWith(PREFIX))) return [{ type: "text", text: "OK" }];
  const names = new Map<string, string>();
  const results: ToolOutcome[] = [];
  let turns = 0;
  for (const m of req.messages) {
    if (m.role === "assistant") turns++;
    if (typeof m.content === "string") continue;
    for (const b of m.content) {
      if (b.type === "tool_use") names.set(String(b.id), toSubstation(String(b.name)));
      if (b.type === "tool_result") results.push({ name: names.get(String(b.tool_use_id)) ?? "unknown", text: textOf(b.content).replace(REMINDER, ""), isError: b.is_error === true, turn: turns });
    }
  }
  // A real model stops after finish succeeds; the script would repeat it.
  const last = results.at(-1);
  if (last?.name === "finish" && !last.isError) return [{ type: "text", text: "Done." }];
  const systemPrompt = typeof req.system === "string" ? req.system : (req.system ?? []).map((b) => String(b.text ?? "")).join("\n");
  const turn = req.messages.filter((m) => m.role === "assistant").length;
  const calls = scriptedStep({ systemPrompt, tools: tools.map(toSubstation), schemas: Object.fromEntries((req.tools ?? []).map((t) => [toSubstation(t.name), t.input_schema ?? {}])), user: userText(req.messages), turn, results });
  return calls.map((c, i) => toToolUse(c, `toolu_mock_${turn}_${i}_${Math.random().toString(36).slice(2, 8)}`));
}

// --- OpenAI Chat Completions (Hermes) ----------------------------------------

const CLARIFY = "clarify";
interface ChatRequest {
  model: string;
  stream?: boolean;
  tools?: { function: { name: string; parameters?: Record<string, unknown> } }[];
  messages: { role: string; content?: unknown; tool_calls?: { id: string; function: { name: string; arguments: string } }[]; tool_call_id?: string }[];
}
interface ChatToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

/** A tool result's text, and whether the harness flagged it as an error (Hermes: `{"error": "..."}`). */
function chatResult(content: unknown): { text: string; isError: boolean } {
  // Hermes adds a warning after the result when the same call fails again; the script reads the result alone.
  const text = textOf(content).replace(/\n\n\[Tool loop (?:warning|hard stop): [\s\S]*\]$/, "");
  try {
    const parsed = JSON.parse(text) as { error?: unknown; user_response?: unknown };
    if (parsed && typeof parsed.error === "string") return { text: parsed.error, isError: true };
    // clarify's result: {"question", "choices_offered", "user_response"}; the answer is user_response.
    if (parsed && typeof parsed.user_response === "string") return { text: parsed.user_response, isError: false };
  } catch {
    // Plain text.
  }
  return { text, isError: false };
}

/** The script's view of a Chat Completions request: the tool calls to make, or a text reply. */
function chatStep(req: ChatRequest): { text?: string; calls: ChatToolCall[] } {
  const tools = (req.tools ?? []).map((t) => t.function.name);
  // Requests without the Substation tools (e.g. a harness's own housekeeping) get plain text.
  if (!tools.includes("finish")) return { text: "OK", calls: [] };
  const names = new Map<string, string>();
  const results: ToolOutcome[] = [];
  let turns = 0;
  for (const m of req.messages) {
    if (m.role === "assistant") turns++;
    for (const c of m.tool_calls ?? []) names.set(c.id, c.function.name === CLARIFY ? "request_approval" : c.function.name);
    if (m.role === "tool") results.push({ name: names.get(String(m.tool_call_id)) ?? "unknown", ...chatResult(m.content), turn: turns });
  }
  const last = results.at(-1);
  if (last?.name === "finish" && !last.isError) return { text: "Done.", calls: [] };
  const systemPrompt = req.messages.filter((m) => m.role === "system").map((m) => textOf(m.content)).join("\n");
  const turn = req.messages.filter((m) => m.role === "assistant").length;
  const calls = scriptedStep({ systemPrompt, tools: tools.map((t) => (t === CLARIFY ? "request_approval" : t)), schemas: Object.fromEntries((req.tools ?? []).map((t) => [t.function.name, t.function.parameters ?? {}])), user: userText(req.messages), turn, results });
  return {
    calls: calls.map((c, i) => ({
      id: `call_mock_${turn}_${i}_${Math.random().toString(36).slice(2, 8)}`,
      type: "function",
      function:
        c.name === "request_approval" && tools.includes(CLARIFY)
          ? { name: CLARIFY, arguments: JSON.stringify({ question: c.args.question, choices: c.args.options }) }
          : { name: c.name, arguments: JSON.stringify(c.args) },
    })),
  };
}

function sendChat(res: import("node:http").ServerResponse, request: ChatRequest, step: { text?: string; calls: ChatToolCall[] }) {
  const id = `chatcmpl_mock_${Date.now()}`;
  const finish = step.calls.length ? "tool_calls" : "stop";
  const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
  const message = { role: "assistant", content: step.text ?? null, ...(step.calls.length ? { tool_calls: step.calls } : {}) };
  if (!request.stream) {
    res.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({ id, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: request.model, choices: [{ index: 0, message, finish_reason: finish }], usage }),
    );
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const chunk = (delta: object, finishReason: string | null, extra: object = {}) =>
    res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: request.model, choices: [{ index: 0, delta, finish_reason: finishReason }], ...extra })}\n\n`);
  chunk({ role: "assistant", content: step.text ?? "" }, null);
  step.calls.forEach((c, index) => chunk({ tool_calls: [{ index, id: c.id, type: "function", function: c.function }] }, null));
  chunk({}, finish, { usage });
  res.write("data: [DONE]\n\n");
  res.end();
}

/** Starts the server on a free local port; returns its base URL (ANTHROPIC_BASE_URL; add /v1 for an OpenAI base URL). */
export async function startMockServer(): Promise<{ url: string; server: Server }> {
  const delayMs = mockDelayMs();
  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      // A request the mock can't read (bad JSON, an unexpected shape) gets an API error, not a dead socket.
      const message = `The mocked model could not answer this request: ${err instanceof Error ? err.message : String(err)}`;
      if (res.headersSent) res.end();
      else res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message } }));
    });
  });
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Decode once, after the last chunk: a character such as "§" can be split across chunks.
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    if (req.method === "POST" && req.url?.startsWith("/v1/chat/completions")) {
      const request = JSON.parse(body || "{}") as ChatRequest;
      const step = chatStep(request);
      if (delayMs > 0 && step.calls.length) await new Promise((r) => setTimeout(r, delayMs));
      sendChat(res, request, step);
      return;
    }
    if (req.method !== "POST" || !req.url?.startsWith("/v1/messages")) {
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: `The mocked model serves POST /v1/messages and /v1/chat/completions only, not ${req.method} ${req.url}.` } }));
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
  }
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}
