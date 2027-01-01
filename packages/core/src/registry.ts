/**
 * Registry validation, shared by `createEngine` (throws on errors) and
 * `npm run check` (prints JSON). Every issue states the fix.
 */
import { BUILTIN_TOOLS } from "./contract.js";
import type { ToolDefinition, InteractionDefinition } from "./define.js";
import { toToolSpec } from "./tools.js";

/** Artifact types the engine owns; their events never trigger interactions. */
const ENGINE_ARTIFACTS = new Set(["run", "proposal", "approval"]);

export interface RegistryIssue {
  severity: "error" | "warning";
  /** `unused_tool`, `no_interactions`, `not_registered`, `change_renamed` and `change_not_recorded` come from `npm run check`, which also sees the app's files. */
  code:
    | "not_an_interaction"
    | "duplicate_interaction"
    | "engine_trigger"
    | "invalid_input_schema"
    | "not_registered"
    | "duplicate_tool"
    | "builtin_shadowed"
    | "not_a_tool"
    | "not_a_resolver"
    | "duplicate_resolver"
    | "denied_tool_listed"
    | "unused_tool"
    | "change_renamed"
    | "change_not_recorded"
    | "no_interactions"
    | "policy_override";
  interaction?: string;
  tool?: string;
  message: string;
}

export function validateRegistry(interactions: InteractionDefinition[]): RegistryIssue[] {
  const issues: RegistryIssue[] = [];
  const interactionNames = new Set<string>();
  const toolsByName = new Map<string, ToolDefinition>();

  for (const interaction of interactions) {
    if (interaction?.kind !== "interaction") {
      issues.push({
        severity: "error",
        code: "not_an_interaction",
        message: `An entry in interactions is not an interaction. Pass objects created with defineInteraction().`,
      });
      continue;
    }
    if (interactionNames.has(interaction.name)) {
      issues.push({
        severity: "error",
        code: "duplicate_interaction",
        interaction: interaction.name,
        message: `Interaction "${interaction.name}" is registered twice. Rename one or remove the duplicate from the interactions list.`,
      });
    }
    interactionNames.add(interaction.name);
    const triggerType = interaction.trigger.on.slice(0, interaction.trigger.on.lastIndexOf("."));
    if (ENGINE_ARTIFACTS.has(triggerType)) {
      issues.push({
        severity: "error",
        code: "engine_trigger",
        interaction: interaction.name,
        message: `Interaction "${interaction.name}" triggers on "${interaction.trigger.on}", but the engine never triggers interactions on its own runs, proposals or approval requests. Trigger on an artifact your app records with engine.record(), e.g. "doc.updated".`,
      });
    }

    const resolverNames = new Set<string>();
    for (const resolver of interaction.context) {
      if (resolver?.kind !== "resolver") {
        issues.push({
          severity: "error",
          code: "not_a_resolver",
          interaction: interaction.name,
          message: `Interaction "${interaction.name}" lists something in context that is not a resolver. Create it with defineResolver() (agent/resolvers.ts) or take it from a kit (@substation-ai/kits).`,
        });
        continue;
      }
      if (resolverNames.has(resolver.name)) {
        issues.push({
          severity: "error",
          code: "duplicate_resolver",
          interaction: interaction.name,
          message: `Interaction "${interaction.name}" has two resolvers named "${resolver.name}"; the second would overwrite the first in the context package. Rename one.`,
        });
      }
      resolverNames.add(resolver.name);
    }

    for (const tool of interaction.tools) {
      if (tool?.kind !== "tool") {
        issues.push({
          severity: "error",
          code: "not_a_tool",
          interaction: interaction.name,
          message: `Interaction "${interaction.name}" lists something in tools that is not a tool. Create it with defineTool() (agent/tools.ts) or take it from a kit (@substation-ai/kits).`,
        });
        continue;
      }
      if ((BUILTIN_TOOLS as readonly string[]).includes(tool.name)) {
        issues.push({
          severity: "error",
          code: "builtin_shadowed",
          interaction: interaction.name,
          tool: tool.name,
          message: `Tool "${tool.name}" has the name of a built-in tool. Rename it; built-ins are added to every run automatically.`,
        });
      }
      const existing = toolsByName.get(tool.name);
      if (existing && existing !== tool) {
        const sameShape = existing.policy === tool.policy;
        issues.push({
          severity: "error",
          code: sameShape ? "duplicate_tool" : "policy_override",
          interaction: interaction.name,
          tool: tool.name,
          message: sameShape
            ? `Two different tools are named "${tool.name}". Give each a unique name, or reuse the same object (create a kit once and share it).`
            : `Tool "${tool.name}" is defined twice with different policies, which would let one interaction override another's policy. Define it once (create a kit once) and share the object; use a policy function if the decision depends on input.`,
        });
      }
      toolsByName.set(tool.name, tool);
      try {
        toToolSpec(tool);
      } catch (err) {
        issues.push({ severity: "error", code: "invalid_input_schema", interaction: interaction.name, tool: tool.name, message: (err as Error).message });
      }
      if (tool.policy === "deny") {
        issues.push({
          severity: "warning",
          code: "denied_tool_listed",
          interaction: interaction.name,
          tool: tool.name,
          message: `Tool "${tool.name}" has policy "deny", so it is never shown to the agent. Remove it from "${interaction.name}".tools or change its policy.`,
        });
      }
    }
  }
  return issues;
}
