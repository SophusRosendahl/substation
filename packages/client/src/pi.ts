/**
 * Run a context package on Pi's agent loop (@earendil-works/pi-agent-core).
 * Every tool call goes through the engine; the harness never applies policy.
 *
 *     await workLoop(client, (pkg, { signal }) => runWithPi(pkg, client, { model, signal }), { signal });
 */
import { Agent, type AgentEvent, type AgentTool } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";
import type { ContextPackage, ToolSpec } from "@substation-ai/core";
import type { SubstationClient, RunEnd } from "./index.js";
import { runSession, STOPPED_SUMMARY, type RunSession } from "./session.js";

/**
 * Converts engine tool specs to Pi tools that call back into the engine through
 * `session`, which records what happened. runWithPi uses this; call it
 * yourself only to build your own Pi agent.
 *
 * Approvals: Pi has no native "ask the user" hook (its beforeToolCall can only
 * block a call), so the engine's built-in `request_approval` tool is exposed as
 * the fallback. We never set beforeToolCall: engine policy already governs
 * every Substation tool, without blocking, so there is no second approval prompt.
 */
export function toPiTools(pkg: ContextPackage, session: RunSession): AgentTool[] {
  return pkg.tools.map((spec: ToolSpec): AgentTool => ({
    name: spec.name,
    label: spec.name,
    description: spec.description,
    // Pi validates plain JSON Schema as well as TypeBox schemas.
    parameters: spec.inputSchema as unknown as AgentTool["parameters"],
    executionMode: "sequential",
    async execute(toolCallId, params) {
      // Pi's tool call id is the idempotency key.
      const result = await session.call(spec.name, params, toolCallId);
      if (result.status === "error" || result.status === "denied") throw new Error(result.text);
      return { content: [{ type: "text", text: result.text }], details: result, terminate: spec.name === "finish" };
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
export async function runWithPi(pkg: ContextPackage, client: SubstationClient, options: RunWithPiOptions): Promise<RunEnd | void> {
  const maxTurns = options.maxTurns ?? 25;
  const log = options.log ?? ((line: string) => console.log(`[harness] ${line}`));
  const session = runSession(pkg, client, log);
  const tools = new Set(pkg.tools.map((t) => t.name));
  const unknownArgs = new Map<string, unknown>();
  let turns = 0;
  const agent = new Agent({
    initialState: { systemPrompt: pkg.prompt.system, model: options.model, tools: toPiTools(pkg, session) },
    toolExecution: "sequential",
    ...(options.getApiKey ? { getApiKey: options.getApiKey } : {}),
  });
  agent.subscribe(async (e) => {
    if (e.type === "turn_end" && (session.over || ++turns >= maxTurns)) agent.abort();
    // Pi answers a tool name it doesn't know with "Tool x not found", before any
    // hook runs. Send the call to the engine instead, so the run's detail records
    // it and the model gets the engine's answer (which tools it can use). Pi
    // awaits listeners and builds the tool result message from this `result`.
    if (e.type === "tool_execution_start" && !tools.has(e.toolName)) unknownArgs.set(e.toolCallId, e.args);
    if (e.type === "tool_execution_end" && unknownArgs.has(e.toolCallId)) {
      try {
        const result = await session.call(e.toolName, unknownArgs.get(e.toolCallId) ?? {}, e.toolCallId);
        e.result.content = [{ type: "text", text: result.text }];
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
  // New input that arrives while the agent works comes back from finish; it is the next prompt.
  let prompt: string | undefined = pkg.prompt.user;
  try {
    while (prompt !== undefined) {
      try {
        if (!options.signal?.aborted) await agent.prompt(prompt);
      } catch (err) {
        thrown = err;
      }
      prompt = undefined;
      if (session.over) break;
      const last = [...agent.state.messages].reverse().find((m): m is AssistantMessage => m.role === "assistant");
      const end = await session.end(stopOf(last, {
        stopped: !!options.signal?.aborted,
        outOfTurns: turns >= maxTurns && last?.stopReason === "aborted",
        maxTurns,
        error: thrown ? `Harness error: ${(thrown as Error).message}` : undefined,
      }), { attempts: options.signal?.aborted ? 1 : 5 });
      if ("next" in end) prompt = end.next;
      // Hand the intended end back (workLoop retries it with the same key), so an
      // unreachable engine can't turn a pending question into a failed run.
      if ("unreachable" in end) {
        if (thrown) log(`harness error: ${(thrown as Error).message}`);
        return end.unreachable;
      }
    }
  } finally {
    options.signal?.removeEventListener("abort", stop);
  }
  if (thrown) throw thrown;
}

/** Why the model stopped without finish, from its last message. */
function stopOf(last: AssistantMessage | undefined, why: { stopped: boolean; outOfTurns: boolean; maxTurns: number; error?: string }): { text?: string; problem?: string } {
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
  return { ...(text ? { text } : {}), ...(problem ? { problem } : {}) };
}
