/**
 * Run a context package on Pi's agent loop (@mariozechner/pi-agent-core).
 * Every tool call goes through the engine; the harness never applies policy.
 *
 *     await workLoop(client, (pkg, { signal }) => runWithPi(pkg, client, { model, signal }), { signal });
 */
import { Agent, type AgentEvent, type AgentTool } from "@mariozechner/pi-agent-core";
import type { AssistantMessage, Model } from "@mariozechner/pi-ai";
import type { ContextPackage, ToolSpec } from "@agentos/core";
import { endRun, STOPPED_SUMMARY } from "./end-run.js";
import { describeResult, systemPrompt, type AgentosClient, type RunEnd } from "./index.js";

const POLICY_NOTE: Record<ToolSpec["policy"], string> = {
  auto: "",
  propose: "\n(Creates a proposal for a human to approve; nothing changes until they do.)",
  dynamic: "\n(The app's rules decide each call: it is applied, becomes a proposal for a human, or is refused. The result says which.)",
};

/** What the tools saw while the agent worked; runWithPi reads it to decide how to end the run. */
export interface PiRunState {
  /** finish succeeded. */
  finished: boolean;
  /** The engine said the run is no longer active (e.g. cancelled). */
  ended: boolean;
  /** request_approval succeeded: the question is pending. */
  asked: boolean;
  /** Tool calls the provider sent without an id so far; numbers their idempotency keys. */
  unnamed: number;
}

/** Pi's tool call id, or `<tool>#<n>` (numbered within the run) when the provider sent none. */
const idempotencyKey = (state: PiRunState, toolCallId: string, tool: string) => toolCallId || `${tool}#${++state.unnamed}`;

/**
 * Converts engine tool specs to Pi tools that call back into the engine and
 * record what happened in `state`. runWithPi uses this; call it yourself only
 * to build your own Pi agent.
 *
 * Approvals: Pi has no native "ask the user" hook (its beforeToolCall can only
 * block a call), so the engine's built-in `request_approval` tool is exposed as
 * the fallback. We never set beforeToolCall: engine policy already governs
 * every agentos tool, without blocking, so there is no second approval prompt.
 */
export function toPiTools(
  pkg: ContextPackage,
  client: AgentosClient,
  state: PiRunState = { finished: false, ended: false, asked: false, unnamed: 0 },
): AgentTool[] {
  return pkg.tools.map((spec: ToolSpec): AgentTool => ({
    name: spec.name,
    label: spec.name,
    description: spec.description + POLICY_NOTE[spec.policy],
    // Pi validates plain JSON Schema as well as TypeBox schemas.
    parameters: spec.inputSchema as unknown as AgentTool["parameters"],
    executionMode: "sequential",
    async execute(toolCallId, params) {
      const result = await client.callTool(pkg.run.id, spec.name, params, idempotencyKey(state, toolCallId, spec.name));
      if (result.status === "error" && result.code === "run_ended") state.ended = true;
      if (result.status === "error" || result.status === "denied") throw new Error(describeResult(result, spec.name));
      if (spec.name === "finish") state.finished = true;
      if (spec.name === "request_approval") state.asked = true;
      return { content: [{ type: "text", text: describeResult(result, spec.name) }], details: result, terminate: spec.name === "finish" };
    },
  }));
}

export interface RunWithPiOptions {
  model: Model<any>;
  /** Model turns before the harness gives up and ends the run `failed`. Default 25. */
  maxTurns?: number;
  /** Aborts the agent. The run ends `failed` (or `needs_input` if the agent asked a question) unless it finished. */
  signal?: AbortSignal;
  /** Called for each Pi agent event, e.g. for logging. */
  onEvent?: (event: AgentEvent) => void;
  /** Default: console.log with a `[harness]` prefix. */
  log?: (line: string) => void;
  /**
   * The model provider's API key. Default: Pi reads its own environment variable
   * for the provider (e.g. ANTHROPIC_API_KEY). Set it for providers Pi has no
   * variable for, such as a custom OpenAI-compatible endpoint.
   */
  getApiKey?: (provider: string) => string | undefined | Promise<string | undefined>;
}

/**
 * Runs one claimed package to completion. Ends the run, calling finish itself
 * if the model did not, and stops the agent once the run has ended. If the
 * engine can't be reached to end it, returns the intended end, so `workLoop`
 * (whose handler this fits) keeps trying it.
 */
export async function runWithPi(pkg: ContextPackage, client: AgentosClient, options: RunWithPiOptions): Promise<RunEnd | void> {
  const maxTurns = options.maxTurns ?? 25;
  const log = options.log ?? ((line: string) => console.log(`[harness] ${line}`));
  const state: PiRunState = { finished: false, ended: false, asked: false, unnamed: 0 };
  const tools = new Set(pkg.tools.map((t) => t.name));
  const unknownArgs = new Map<string, unknown>();
  let turns = 0;
  const agent = new Agent({
    initialState: { systemPrompt: systemPrompt(pkg), model: options.model, tools: toPiTools(pkg, client, state) },
    toolExecution: "sequential",
    ...(options.getApiKey ? { getApiKey: options.getApiKey } : {}),
  });
  agent.subscribe(async (e) => {
    if (e.type === "turn_end" && (state.finished || state.ended || ++turns >= maxTurns)) agent.abort();
    // Pi answers a tool name it doesn't know with "Tool x not found", before any
    // hook runs. Send the call to the engine instead, so the run's detail records
    // it and the model gets the engine's answer (which tools it can use). Pi
    // awaits listeners and builds the tool result message from this `result`.
    if (e.type === "tool_execution_start" && !tools.has(e.toolName)) unknownArgs.set(e.toolCallId, e.args);
    if (e.type === "tool_execution_end" && unknownArgs.has(e.toolCallId)) {
      try {
        const result = await client.callTool(pkg.run.id, e.toolName, unknownArgs.get(e.toolCallId) ?? {}, idempotencyKey(state, e.toolCallId, e.toolName));
        if (result.status === "error" && result.code === "run_ended") state.ended = true;
        e.result.content = [{ type: "text", text: describeResult(result, e.toolName) }];
      } catch (err) {
        log(`could not report the unknown tool call ${e.toolName} to the engine: ${(err as Error).message}`);
      }
      unknownArgs.delete(e.toolCallId);
    }
    options.onEvent?.(e);
  });
  const stop = () => agent.abort();
  options.signal?.addEventListener("abort", stop, { once: true });
  let thrown: unknown;
  try {
    if (!options.signal?.aborted) await agent.prompt("Begin.");
  } catch (err) {
    thrown = err;
  } finally {
    options.signal?.removeEventListener("abort", stop);
  }
  if (!state.finished && !state.ended) {
    const last = [...agent.state.messages].reverse().find((m): m is AssistantMessage => m.role === "assistant");
    const end = fallbackEnd(state, last, {
      stopped: !!options.signal?.aborted,
      outOfTurns: turns >= maxTurns && last?.stopReason === "aborted",
      maxTurns,
      error: thrown ? `Harness error: ${(thrown as Error).message}` : undefined,
    });
    try {
      await endRun(client, pkg.run.id, end, log, options.signal?.aborted ? 1 : 5);
    } catch (err) {
      // Hand the intended end back (workLoop retries it with the same key), so an
      // unreachable engine can't turn a pending question into a failed run.
      log((err as Error).message);
      if (thrown) log(`harness error: ${(thrown as Error).message}`);
      return end;
    }
  }
  if (thrown) throw thrown;
}

/** How to end a run the model did not finish. A pending question always wins: its answer starts a continuation. */
function fallbackEnd(
  state: PiRunState,
  last: AssistantMessage | undefined,
  why: { stopped: boolean; outOfTurns: boolean; maxTurns: number; error?: string },
): RunEnd {
  const text = last?.content
    .map((c) => (c.type === "text" ? c.text : ""))
    .join("")
    .trim();
  const problem = why.stopped
    ? STOPPED_SUMMARY
    : why.outOfTurns
      ? `Stopped after ${why.maxTurns} model turns without calling finish. Raise maxTurns in runWithPi's options or simplify the instructions.`
      : why.error
        ? why.error
        : last?.stopReason === "error"
          ? `Model error: ${(last.errorMessage ?? "unknown").replace(/\.$/, "")}.${/api key|unauthori[sz]ed|401/i.test(last.errorMessage ?? "") ? " Check the model provider's API key in the harness environment." : ""}`
          : last?.stopReason === "length"
            ? "The model's output was cut off (max tokens) before it called finish. Raise the model's maxTokens."
            : undefined;
  if (state.asked) {
    return { outcome: "needs_input", summary: `Waiting for an answer to the approval request.${problem ? ` (Then: ${problem})` : ""}` };
  }
  if (problem) return { outcome: "failed", summary: problem };
  return { outcome: "done", summary: text ? truncate(text, 200) : "Ended without calling finish." };
}

const truncate = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
