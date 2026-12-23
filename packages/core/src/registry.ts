/**
 * Registry validation, shared by `createEngine` (throws on errors) and
 * `npm run check` (prints JSON). Every issue states the fix.
 */
import { BUILTIN_TOOLS } from "./contract.js";
import type { ActionDefinition, InteractionDefinition } from "./define.js";
import { toToolSpec } from "./tools.js";

/** Artifact types the engine owns; their events never trigger interactions. */
const ENGINE_ARTIFACTS = new Set(["run", "proposal", "approval"]);

export interface RegistryIssue {
  severity: "error" | "warning";
  /** `unused_action`, `no_interactions` and `not_registered` come from `npm run check`, which also sees the app's files. */
  code:
    | "not_an_interaction"
    | "duplicate_interaction"
    | "engine_trigger"
    | "invalid_input_schema"
    | "not_registered"
    | "duplicate_action"
    | "builtin_shadowed"
    | "not_an_action"
    | "not_a_resolver"
    | "duplicate_resolver"
    | "denied_action_listed"
    | "unused_action"
    | "no_interactions"
    | "policy_override";
  interaction?: string;
  action?: string;
  message: string;
}

export function validateRegistry(interactions: InteractionDefinition[]): RegistryIssue[] {
  const issues: RegistryIssue[] = [];
  const interactionNames = new Set<string>();
  const actionsByName = new Map<string, ActionDefinition>();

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
          message: `Interaction "${interaction.name}" lists something in context that is not a resolver. Create it with defineResolver() (agent/resolvers.ts) or take it from a kit (@substation/kits).`,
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

    for (const action of interaction.actions) {
      if (action?.kind !== "action") {
        issues.push({
          severity: "error",
          code: "not_an_action",
          interaction: interaction.name,
          message: `Interaction "${interaction.name}" lists something in actions that is not an action. Create it with defineAction() (agent/actions.ts) or take it from a kit (@substation/kits).`,
        });
        continue;
      }
      if ((BUILTIN_TOOLS as readonly string[]).includes(action.name)) {
        issues.push({
          severity: "error",
          code: "builtin_shadowed",
          interaction: interaction.name,
          action: action.name,
          message: `Action "${action.name}" has the name of a built-in tool. Rename it; built-ins are added to every run automatically.`,
        });
      }
      const existing = actionsByName.get(action.name);
      if (existing && existing !== action) {
        const sameShape = existing.policy === action.policy;
        issues.push({
          severity: "error",
          code: sameShape ? "duplicate_action" : "policy_override",
          interaction: interaction.name,
          action: action.name,
          message: sameShape
            ? `Two different actions are named "${action.name}". Give each a unique name, or reuse the same object (create a kit once and share it).`
            : `Action "${action.name}" is defined twice with different policies, which would let one interaction override another's policy. Define it once (create a kit once) and share the object; use a policy function if the decision depends on input.`,
        });
      }
      actionsByName.set(action.name, action);
      try {
        toToolSpec(action);
      } catch (err) {
        issues.push({ severity: "error", code: "invalid_input_schema", interaction: interaction.name, action: action.name, message: (err as Error).message });
      }
      if (action.policy === "deny") {
        issues.push({
          severity: "warning",
          code: "denied_action_listed",
          interaction: interaction.name,
          action: action.name,
          message: `Action "${action.name}" has policy "deny", so it is never shown to the agent. Remove it from "${interaction.name}".actions or change its policy.`,
        });
      }
    }
  }
  return issues;
}
