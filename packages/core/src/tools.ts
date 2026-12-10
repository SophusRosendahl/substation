/**
 * Turns an interaction's actions into the tool list a harness receives.
 * One computed set feeds both the context package and the tools the agent
 * can call, so the two can never disagree.
 */
import { z } from "zod";
import type { BuiltinTool, ToolSpec } from "./contract.js";
import type { ActionDefinition, InteractionDefinition } from "./define.js";

/** Input of the built-in `request_approval` tool. */
export const requestApprovalInput = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).min(2).optional(),
  target: z.string().regex(/^[a-z][a-z0-9_-]*(:[^:\s]+)+$/i, "an artifact reference such as thread:t_1").optional(),
});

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
  request_approval: {
    name: "request_approval",
    description:
      "Ask the user a question before you act, e.g. 'Rewrite §7 or just flag it?'. Give options for buttons, or none for a free-text answer. Then call finish with outcome 'needs_input'; the answer starts a new run that continues your work.",
    inputSchema: z.toJSONSchema(requestApprovalInput),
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
