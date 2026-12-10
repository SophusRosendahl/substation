/**
 * Turns an interaction's actions into the tool list a harness receives.
 * One computed set feeds both the context package and the tools the agent
 * can call, so the two can never disagree.
 */
import { z } from "zod";
import type { BuiltinTool, ToolSpec } from "./contract.js";
import type { ActionDefinition, InteractionDefinition } from "./define.js";

const builtinSpecs: Record<BuiltinTool, ToolSpec> = {
  report_progress: {
    name: "report_progress",
    description: "Show a short status line to the people watching, e.g. 'Reading playbook…'.",
    inputSchema: z.toJSONSchema(z.object({ message: z.string().max(140) })),
    policy: "auto",
  },
  finish: {
    name: "finish",
    description:
      "End the run. Use outcome 'needs_input' after asking a clarifying question; the user's reply starts a new run.",
    inputSchema: z.toJSONSchema(
      z.object({
        outcome: z.enum(["done", "needs_input", "failed"]),
        summary: z.string(),
      }),
    ),
    policy: "auto",
  },
};

export function toToolSpec(action: ActionDefinition): ToolSpec | null {
  // A fixed `deny` is never shown to the agent. A policy function is decided
  // per call by the engine; the agent is told to expect a proposal.
  if (action.policy === "deny") return null;
  const policy = typeof action.policy === "function" ? "propose" : action.policy;
  return {
    name: action.name,
    description: action.description,
    inputSchema: z.toJSONSchema(action.input),
    policy,
  };
}

/** The allowed tool set for one interaction: its actions minus denied ones, plus built-ins. */
export function toolsFor(interaction: InteractionDefinition): ToolSpec[] {
  const specs = interaction.actions
    .map(toToolSpec)
    .filter((spec): spec is ToolSpec => spec !== null);
  return [...specs, ...Object.values(builtinSpecs)];
}
