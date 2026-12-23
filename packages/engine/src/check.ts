/**
 * `substation check`: is an app's agent wired correctly? Loads the app's
 * agent/interactions.ts, its tools (agent/tools.ts or agent/actions.ts) and
 * agent/os.ts, and reports what is wrong, each issue with its fix.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { toolsFor, validateRegistry, type ActionDefinition, type InteractionDefinition, type RegistryIssue } from "@substation/core";
import type { AgentOS } from "./os.js";

export interface AppReport {
  /** The app's folder name. */
  app: string;
  interactions: { name: string; trigger: string; context: string[]; tools?: { name: string; policy: string }[] }[];
  issues: RegistryIssue[];
}

const isAction = (v: unknown): v is ActionDefinition => (v as ActionDefinition)?.kind === "action";

/** Checks the app in `dir` (the folder that holds `agent/`). Imports the app's modules, so run it once per process. */
export async function checkApp(dir: string): Promise<AppReport> {
  const agent = path.join(dir, "agent");
  const issues: RegistryIssue[] = [];
  const load = async (file: string): Promise<Record<string, unknown>> => (existsSync(path.join(agent, file)) ? await import(pathToFileURL(path.join(agent, file)).href) : {});
  const interactions = Object.values(await load("interactions.ts")).filter((v): v is InteractionDefinition => (v as InteractionDefinition)?.kind === "interaction");

  // The app's tools: exports of agent/tools.ts (or agent/actions.ts), and those of the kits it exports (e.g. `docs.proposeEdit`).
  const toolsFile = ["tools.ts", "actions.ts"].find((f) => existsSync(path.join(agent, f)));
  const tools = Object.entries(toolsFile ? await load(toolsFile) : {}).flatMap(([name, v]) =>
    isAction(v) ? [{ action: v, from: name }] : v && typeof v === "object" ? Object.entries(v).filter(([, a]) => isAction(a)).map(([key, a]) => ({ action: a as ActionDefinition, from: `${name}.${key}` })) : [],
  );

  const registryIssues = validateRegistry(interactions);
  issues.push(...registryIssues);
  // toolsFor throws for an interaction the registry rejects; those errors are already in issues.
  const rejected = new Set(registryIssues.filter((i) => i.severity === "error").map((i) => i.interaction));
  const used = new Set(interactions.flatMap((i) => i.actions));
  for (const { action, from } of tools) {
    if (!used.has(action)) {
      issues.push({ severity: "warning", code: "unused_action", action: action.name, message: `Tool "${action.name}" (${from} in agent/${toolsFile}) is not listed by any interaction. Add ${from} to an interaction's actions, or delete it.` });
    }
  }
  if (!interactions.length) {
    issues.push({ severity: "warning", code: "no_interactions", message: "No interactions exported from agent/interactions.ts. Export them with `export const x = defineInteraction(...)`." });
  }
  // Only the OS runs interactions. Its engine throws on an invalid registry, so load it once the exports are valid.
  if (!rejected.size) {
    const os = (await load("os.ts")).os as AgentOS | undefined;
    if (!os?.engine?.interactions) {
      issues.push({ severity: "error", code: "not_registered", message: "agent/os.ts must export the OS: `export const os = new AgentOS({ interactions: Object.values(interactions), api })`. Without it no interaction runs." });
    } else {
      const registered = new Set(os.engine.interactions.map((i) => i.name));
      for (const i of interactions.filter((i) => !registered.has(i.name))) {
        issues.push({ severity: "error", code: "not_registered", interaction: i.name, message: `Interaction "${i.name}" is exported from agent/interactions.ts but agent/os.ts does not pass it to new AgentOS, so it never runs. Add it to the OS's interactions.` });
      }
      await os.stop();
    }
  }
  return {
    app: path.basename(path.resolve(dir)),
    interactions: interactions.map((i) => ({
      name: i.name,
      trigger: i.trigger.on,
      context: i.context.map((r) => r?.name),
      // `dynamic`: a policy function decides each call (applied, proposed or refused).
      ...(rejected.has(i.name) ? {} : { tools: toolsFor(i).map((t) => ({ name: t.name, policy: t.policy })) }),
    })),
    issues,
  };
}
