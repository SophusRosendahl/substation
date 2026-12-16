/**
 * Run a context package on the Claude Agent SDK (Claude Code as a library).
 * Every tool call goes through the engine; the harness never applies policy.
 *
 *     await workLoop(client, (pkg, { signal }) =>
 *       runWithClaudeAgent(pkg, client, { model: "claude-opus-5-5", env: { ANTHROPIC_API_KEY: key }, signal }), { signal });
 *
 * - Tools: the package's tools are served from an in-process MCP server named
 *   "agentos", so the model sees them as `mcp__agentos__<name>`; bare names are
 *   aliased to them. Claude Code's own tools (files, shell, web) are off.
 * - Asking the user: Claude Code's native hook, AskUserQuestion, maps to
 *   `client.requestApproval()` (AGENTS.md rule 11), so the run waits for the
 *   answer and carries on in the same run. The engine's `request_approval`
 *   tool is not offered. If nobody answers in time, the run ends `needs_input`
 *   and the answer starts a continuation run, as with Pi.
 * - Environment: the Claude Code process gets only what `env` names, plus
 *   PATH and proxy settings, and a throwaway home and config directory. It
 *   never inherits this process's environment or the user's ~/.claude, so it
 *   cannot pick up credentials it was not given.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSdkMcpServer, query, type CanUseTool, type Query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ContextPackage, ToolSpec } from "@agentos/core";
import { z } from "zod";
import { endRun, STOPPED_SUMMARY } from "./end-run.js";
import type { AgentosClient, RunEnd } from "./index.js";

const SERVER = "agentos";
const mcpName = (tool: string) => `mcp__${SERVER}__${tool}`;

/** Claude Code's own "ask the user" tool. Create the client with `{ ask: CLAUDE_ASK }`. */
export const CLAUDE_ASK = "AskUserQuestion";

/** Proxy and TLS settings the Claude Code process needs to reach the network; none of them is a credential. */
const PASS_THROUGH = ["PATH", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"];

export interface RunWithClaudeAgentOptions {
  /** Model id as the endpoint names it, e.g. "claude-opus-5-5", or "qwen3-max" behind an Anthropic-compatible endpoint. */
  model: string;
  /**
   * The model endpoint and its key, e.g. `{ ANTHROPIC_API_KEY }`, or
   * `{ ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN }` for an Anthropic-compatible
   * endpoint. Nothing else of this process's environment reaches Claude Code.
   */
  env: Record<string, string>;
  /** Model turns before the run ends `failed`. Default 25. */
  maxTurns?: number;
  /** How long to wait for an answer to a question before ending the run `needs_input`. Default: the client's (10 minutes). */
  approvalTimeoutMs?: number;
  /** Aborts the agent. The run ends `failed` (or `needs_input` if a question is pending) unless it finished. */
  signal?: AbortSignal;
  /** Called for each Claude Agent SDK message, e.g. for logging. */
  onMessage?: (message: SDKMessage) => void;
  /** Default: console.log with a `[harness]` prefix. */
  log?: (line: string) => void;
  /** The Claude Code executable, when not the one bundled with the SDK. */
  pathToClaudeCodeExecutable?: string;
}

/** What happened while the agent worked; decides how to end a run the model did not finish. */
interface ClaudeRunState {
  finished: boolean;
  ended: boolean;
  /** A question is pending: nobody answered in time. */
  asked: boolean;
  /** Calls without a tool-use id so far; numbers their idempotency keys. */
  calls: number;
}

/** The model's id for this tool call, which Claude Code passes to SDK MCP tools: the idempotency key. */
function toolUseId(extra: unknown): string | undefined {
  const id = (extra as { _meta?: Record<string, unknown> } | undefined)?._meta?.["claudecode/toolUseId"];
  return typeof id === "string" && id ? id : undefined;
}

/**
 * The engine's JSON Schema, as the zod schema the SDK's MCP server takes. The
 * model sees the schema as it is; the server accepts any object, so the engine
 * validates the input and words the error (a stricter zod schema here would
 * answer with the SDK's wording, and drop keys it does not know).
 */
function inputSchema(schema: object): z.ZodRawShape {
  return z.looseObject({}).meta(schema as Record<string, unknown>) as unknown as z.ZodRawShape;
}

/**
 * Runs one claimed package to completion. Ends the run, calling finish itself
 * if the model did not. If the engine can't be reached to end it, returns the
 * intended end, so `workLoop` (whose handler this fits) keeps trying it.
 */
export async function runWithClaudeAgent(pkg: ContextPackage, client: AgentosClient, options: RunWithClaudeAgentOptions): Promise<RunEnd | void> {
  const log = options.log ?? ((line: string) => console.log(`[harness] ${line}`));
  const maxTurns = options.maxTurns ?? 25;
  const state: ClaudeRunState = { finished: false, ended: false, asked: false, calls: 0 };
  const abort = new AbortController();
  const stop = () => abort.abort();
  options.signal?.addEventListener("abort", stop, { once: true });

  // The native "ask the user" hook replaces the engine's request_approval tool: the client names it at claim.
  if (pkg.tools.some((t) => t.name === "request_approval")) {
    throw new Error(`Run ${pkg.run.id} was claimed without ask, so its prompt tells the agent to use request_approval. Create the client with createClient({ harness, ask: CLAUDE_ASK }) for the Claude Agent SDK.`);
  }
  const specs = pkg.tools;
  const server = createSdkMcpServer({
    name: SERVER,
    alwaysLoad: true,
    tools: specs.map((spec) => ({
      name: spec.name,
      description: spec.description,
      inputSchema: inputSchema(spec.inputSchema),
      handler: async (args: Record<string, unknown>, extra: unknown) => {
        const result = await client.callTool(pkg.run.id, spec.name, args, toolUseId(extra) ?? `${spec.name}#${++state.calls}`);
        if (result.status === "error" && result.code === "run_ended") state.ended = true;
        if (spec.name === "finish" && result.status === "executed") state.finished = true;
        // The run is over: stop the agent once this result is delivered. (Pi's
        // tools can end the loop themselves; here the harness interrupts.)
        if (state.finished || state.ended) setImmediate(() => void running?.interrupt().catch(() => {}));
        return { content: [{ type: "text" as const, text: result.text }], isError: result.status === "error" || result.status === "denied" };
      },
    })),
  });

  const agentosTools = new Set(specs.map((s) => mcpName(s.name)));
  const canUseTool: CanUseTool = async (toolName, input, { signal }) => {
    // Engine policy governs agentos tools; never put a second approval prompt in front of them.
    if (agentosTools.has(toolName)) return { behavior: "allow" };
    if (toolName !== CLAUDE_ASK) return { behavior: "deny", message: `${toolName} is not available here. Use only the agentos tools.` };
    const questions = (input.questions ?? []) as { question: string; options?: { label: string }[] }[];
    const answers: Record<string, string> = {};
    for (const q of questions) {
      const outcome = await client.requestApproval(pkg.run.id, {
        question: q.question,
        ...(q.options?.length ? { options: q.options.map((o) => o.label) } : {}),
        ...(options.approvalTimeoutMs !== undefined ? { timeoutMs: options.approvalTimeoutMs } : {}),
        signal,
      });
      if ("timedOut" in outcome) {
        state.asked = true;
        return { behavior: "deny", message: "No answer yet. The run ends here and the answer starts a new run.", interrupt: true };
      }
      const { choice, text } = outcome.answer;
      answers[q.question] = [choice, text].filter(Boolean).join(" — ");
    }
    return { behavior: "allow", updatedInput: { ...input, answers } };
  };

  const home = mkdtempSync(join(tmpdir(), "agentos-claude-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(PASS_THROUGH.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))),
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_TELEMETRY: "1",
    DISABLE_AUTOUPDATER: "1",
    DISABLE_ERROR_REPORTING: "1",
    CLAUDE_AGENT_SDK_CLIENT_APP: "agentos",
    ...options.env,
  };

  let result: Extract<SDKMessage, { type: "result" }> | undefined;
  let running: Query | undefined;
  let thrown: unknown;
  try {
    if (!options.signal?.aborted) {
      running = query({
        prompt: pkg.prompt.user,
        options: {
          model: options.model,
          systemPrompt: pkg.prompt.system,
          tools: [CLAUDE_ASK],
          mcpServers: { [SERVER]: server },
          toolAliases: Object.fromEntries(specs.map((s) => [s.name, mcpName(s.name)])),
          canUseTool,
          settingSources: [],
          persistSession: false,
          maxTurns,
          cwd: home,
          env,
          abortController: abort,
          stderr: (line) => log(`claude: ${line.trimEnd()}`),
          ...(options.pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable: options.pathToClaudeCodeExecutable } : {}),
        },
      });
      for await (const message of running) {
        if (message.type === "result") result = message;
        options.onMessage?.(message);
      }
    }
  } catch (err) {
    // Stopping the agent after finish (or a cancelled run) is not an error.
    if (!state.finished && !state.ended && !abort.signal.aborted) thrown = err;
  } finally {
    options.signal?.removeEventListener("abort", stop);
    rmSync(home, { recursive: true, force: true });
  }

  if (state.finished || state.ended) return;
  const problem = options.signal?.aborted
    ? STOPPED_SUMMARY
    : thrown
      ? `Harness error: ${(thrown as Error).message}`
      : result?.subtype === "error_max_turns"
        ? `Stopped after ${maxTurns} model turns without calling finish. Raise maxTurns in runWithClaudeAgent's options or simplify the instructions.`
        : result && result.subtype !== "success"
          ? `Claude Agent SDK: ${result.subtype}${"errors" in result && result.errors.length ? ` (${result.errors.join("; ")})` : ""}.`
          : result?.is_error
            ? `Model error: ${result.result}${/api key|unauthori[sz]ed|401/i.test(result.result) ? " Check the model endpoint's key in the harness environment." : ""}`
            : undefined;
  const text = result?.subtype === "success" ? result.result.trim() : "";
  const end: RunEnd = state.asked
    ? { outcome: "needs_input", summary: `Waiting for an answer to the approval request.${problem ? ` (Then: ${problem})` : ""}` }
    : problem
      ? { outcome: "failed", summary: problem }
      : { outcome: "done", summary: text ? truncate(text, 200) : "Ended without calling finish." };
  try {
    await endRun(client, pkg.run.id, end, log, options.signal?.aborted ? 1 : 5);
  } catch (err) {
    log((err as Error).message);
    return end;
  }
}

const truncate = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
