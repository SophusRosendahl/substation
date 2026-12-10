/**
 * Turns an interaction's actions into the tool list a harness receives.
 * One computed set feeds both the context package and the tools the agent
 * can call, so the two can never disagree. The built-in tools' inputs are
 * defined here once; the engine validates calls against the same schemas.
 */
import { z } from "zod";
import { ARTIFACT_REF_PATTERN, type BuiltinTool, type FinishOutcome, type ToolSpec } from "./contract.js";
import type { ActionDefinition, InteractionDefinition } from "./define.js";

/** Input of the built-in `report_progress` tool. */
export const reportProgressInput = z.object({ message: z.string().min(1).max(140) });

/** Input of the built-in `finish` tool. */
export const finishInput = z.object({
  outcome: z.enum(["done", "needs_input", "failed"] satisfies FinishOutcome[]),
  summary: z.string(),
});

/** Input of the built-in `request_approval` tool. */
export const requestApprovalInput = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).min(2).optional(),
  target: z.string().regex(ARTIFACT_REF_PATTERN, 'an artifact reference "type:id" such as thread:t_1').optional(),
});

/**
 * The JSON Schema a model sees for a tool input: the input side of the zod
 * schema (fields with `.default()` stay optional). Throws, stating the fix, if
 * the schema cannot be sent to a model.
 */
export function inputJsonSchema(name: string, schema: z.ZodType): Record<string, unknown> {
  let json: Record<string, unknown>;
  try {
    json = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `Action "${name}": its input cannot be sent to a model (${(err as Error).message}). Use JSON types only: ISO strings instead of z.date(), no .transform().`,
    );
  }
  if (json.type !== "object") {
    throw new Error(`Action "${name}": input must be z.object({ ... }); models only accept object arguments.`);
  }
  delete json.$schema;
  return json;
}

const builtinSpecs: Record<BuiltinTool, ToolSpec> = {
  report_progress: {
    name: "report_progress",
    description: "Show a short status line to the people watching, e.g. 'Reading playbook…'.",
    inputSchema: inputJsonSchema("report_progress", reportProgressInput),
    policy: "auto",
  },
  finish: {
    name: "finish",
    description:
      "End the run with an outcome and a one-sentence summary. Use 'needs_input' only right after request_approval: the answer starts a new run that continues your work.",
    inputSchema: inputJsonSchema("finish", finishInput),
    policy: "auto",
  },
  request_approval: {
    name: "request_approval",
    description:
      "Ask the user a question before you act, e.g. 'Rewrite §7 or just flag it?'. Give options for buttons, or none for a free-text answer. One open question at a time. Then call finish with outcome 'needs_input'; the answer starts a new run that continues your work.",
    inputSchema: inputJsonSchema("request_approval", requestApprovalInput),
    policy: "auto",
  },
};

/**
 * A zod error as one line, `path: message; path: message`. The engine uses it
 * in tool errors; apps use it so their own API errors read the same way.
 */
export function formatZodError(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`).join("; ");
}

export function toToolSpec(action: ActionDefinition): ToolSpec | null {
  // A fixed `deny` is never shown to the agent. A policy function is decided
  // per call; the action's description should say what can happen.
  if (action.policy === "deny") return null;
  return {
    name: action.name,
    description: action.description,
    inputSchema: inputJsonSchema(action.name, action.input),
    policy: typeof action.policy === "function" ? "dynamic" : action.policy,
  };
}

/** The allowed tool set for one interaction: its actions minus denied ones, plus built-ins. */
export function toolsFor(interaction: InteractionDefinition): ToolSpec[] {
  const specs = interaction.actions
    .map(toToolSpec)
    .filter((spec): spec is ToolSpec => spec !== null);
  return [...specs, ...Object.values(builtinSpecs)];
}
