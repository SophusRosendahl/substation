/**
 * Run a context package on Pi's agent loop (@mariozechner/pi-agent-core).
 * Every tool call goes through the engine; the harness never applies policy.
 */
import { Agent, type AgentTool } from "@mariozechner/pi-agent-core";
import type { Model } from "@mariozechner/pi-ai";
import type { ContextPackage, ToolSpec } from "@agentos/core";
import { describeResult, systemPrompt, type AgentosClient } from "./index.js";

/**
 * Converts engine tool specs to Pi tools that call back into the engine.
 *
 * Approvals: Pi has no native "ask the user" hook (its beforeToolCall can only
 * block a call), so the engine's built-in `request_approval` tool is exposed as
 * the fallback. We never set beforeToolCall: engine policy already governs
 * every agentos tool, without blocking, so there is no second approval prompt.
 */
export function toPiTools(
  pkg: ContextPackage,
  client: AgentosClient,
  hooks: { onFinish?: () => void; onApprovalRequested?: () => void } = {},
): AgentTool[] {
  return pkg.tools.map((spec: ToolSpec): AgentTool => ({
    name: spec.name,
    label: spec.name,
    description: spec.policy === "propose" ? `${spec.description}\n(Creates a proposal for a human to approve.)` : spec.description,
    // Pi validates plain JSON Schema as well as TypeBox schemas.
    parameters: spec.inputSchema as unknown as AgentTool["parameters"],
    executionMode: "sequential",
    async execute(toolCallId, params) {
      const result = await client.callTool(pkg.run.id, spec.name, params, toolCallId);
      if (result.status === "error" || result.status === "denied") throw new Error(describeResult(result));
      const finished = spec.name === "finish";
      if (finished) hooks.onFinish?.();
      if (spec.name === "request_approval") hooks.onApprovalRequested?.();
      return { content: [{ type: "text", text: describeResult(result) }], details: result, terminate: finished };
    },
  }));
}

export interface RunWithPiOptions {
  model: Model<any>;
  /** Called for each Pi agent event, e.g. for logging. */
  onEvent?: (event: Parameters<Parameters<Agent["subscribe"]>[0]>[0]) => void;
}

/** Runs one claimed package to completion. Always ends the run, calling finish itself if the model did not. */
export async function runWithPi(pkg: ContextPackage, client: AgentosClient, options: RunWithPiOptions): Promise<void> {
  let finished = false;
  let asked = false;
  const agent = new Agent({
    initialState: {
      systemPrompt: systemPrompt(pkg),
      model: options.model,
      tools: toPiTools(pkg, client, { onFinish: () => (finished = true), onApprovalRequested: () => (asked = true) }),
    },
    toolExecution: "sequential",
  });
  if (options.onEvent) agent.subscribe((e) => options.onEvent!(e));
  try {
    await agent.prompt("Begin.");
  } catch (err) {
    if (!finished) {
      await client.callTool(pkg.run.id, "finish", { outcome: "failed", summary: `Harness error: ${(err as Error).message}` }, `${pkg.run.id}:harness-finish`);
    }
    throw err;
  }
  if (!finished) {
    const error = agent.state.errorMessage;
    await client.callTool(
      pkg.run.id,
      "finish",
      error
        ? { outcome: "failed", summary: `Model error: ${error}` }
        : asked
          ? { outcome: "needs_input", summary: "Waiting for an answer to the approval request." }
          : { outcome: "done", summary: "Ended without calling finish." },
      `${pkg.run.id}:harness-finish`,
    );
  }
}

/** Claims and runs packages forever. */
export async function workLoop(client: AgentosClient, options: RunWithPiOptions & { log?: (line: string) => void }): Promise<never> {
  const log = options.log ?? ((line: string) => console.log(`[harness] ${line}`));
  for (;;) {
    try {
      const pkg = await client.claim();
      if (!pkg) continue;
      log(`claimed ${pkg.run.id} (${pkg.run.interaction})`);
      await runWithPi(pkg, client, options);
      log(`finished ${pkg.run.id}`);
    } catch (err) {
      log(`error: ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
