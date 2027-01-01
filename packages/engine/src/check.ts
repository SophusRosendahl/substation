/**
 * `substation check`: is an app's agent wired correctly? Loads the app's
 * agent/interactions.ts, its tools (agent/tools.ts) and
 * agent/station.ts, and reports what is wrong, each issue with its fix. Reads the
 * source of the page and the server for the changes they record (recorded.ts).
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { toolsFor, validateRegistry, type ToolDefinition, type InteractionDefinition, type RegistryIssue } from "@substation-ai/core";
import { loadIntent, validateIntent, type Intent, type IntentIssue } from "./intent.js";
import { intentFile } from "./intent-file.js";
import { checkRecorded } from "./recorded.js";
import type { Substation } from "./substation.js";

export interface AppReport {
  /** The app's folder name. */
  app: string;
  interactions: { name: string; trigger: string; context: string[]; tools?: { name: string; policy: string }[] }[];
  /** The app's intent file (agent/intent.yaml), when it has one: its cases by input type. */
  intent?: { type: string; cases: number; runs: number }[];
  issues: (RegistryIssue | IntentIssue)[];
}

const isTool = (v: unknown): v is ToolDefinition => (v as ToolDefinition)?.kind === "tool";

/** Checks the app in `dir` (the folder that holds `agent/`). Imports the app's modules, so run it once per process. */
export async function checkApp(dir: string): Promise<AppReport> {
  const agent = path.join(dir, "agent");
  const issues: (RegistryIssue | IntentIssue)[] = [];
  const load = async (file: string): Promise<Record<string, unknown>> => (existsSync(path.join(agent, file)) ? await import(pathToFileURL(path.join(agent, file)).href) : {});
  const interactions = Object.values(await load("interactions.ts")).filter((v): v is InteractionDefinition => (v as InteractionDefinition)?.kind === "interaction");

  // The app's tools: exports of agent/tools.ts, and those of the kits it exports (e.g. `docs.proposeEdit`).
  const tools = Object.entries(await load("tools.ts")).flatMap(([name, v]) =>
    isTool(v) ? [{ tool: v, from: name }] : v && typeof v === "object" ? Object.entries(v).filter(([, a]) => isTool(a)).map(([key, a]) => ({ tool: a as ToolDefinition, from: `${name}.${key}` })) : [],
  );

  const registryIssues = validateRegistry(interactions);
  issues.push(...registryIssues);
  // toolsFor throws for an interaction the registry rejects; those errors are already in issues.
  const rejected = new Set(registryIssues.filter((i) => i.severity === "error").map((i) => i.interaction));
  const used = new Set(interactions.flatMap((i) => i.tools));
  for (const { tool, from } of tools) {
    if (!used.has(tool)) {
      issues.push({ severity: "warning", code: "unused_tool", tool: tool.name, message: `Tool "${tool.name}" (${from} in agent/tools.ts) is not listed by any interaction. Add ${from} to an interaction's tools, or delete it.` });
    }
  }
  if (!interactions.length) {
    issues.push({ severity: "warning", code: "no_interactions", message: "No interactions exported from agent/interactions.ts. Export them with `export const x = defineInteraction(...)`." });
  }
  // Only the Substation runs interactions. Its engine throws on an invalid registry, so load it once the exports are valid.
  if (!rejected.size) {
    const station = (await load("station.ts")).station as Substation | undefined;
    if (!station?.engine?.interactions) {
      issues.push({ severity: "error", code: "not_registered", message: "agent/station.ts must export the Substation: `export const station = new Substation({ interactions: Object.values(interactions), api })`. Without it no interaction runs." });
    } else {
      const registered = new Set(station.engine.interactions.map((i) => i.name));
      for (const i of interactions.filter((i) => !registered.has(i.name))) {
        issues.push({ severity: "error", code: "not_registered", interaction: i.name, message: `Interaction "${i.name}" is exported from agent/interactions.ts but agent/station.ts does not pass it to new Substation, so it never runs. Add it to the Substation's interactions.` });
      }
      await station.stop();
    }
  }
  // The intent file the Substation is given must be the one here: otherwise the cases never reach the agent.
  const given = rejected.size ? undefined : ((await load("station.ts")).station as Substation | undefined);
  if (given?.engine) {
    const file = path.resolve(intentFile(dir));
    if (given.intentFile && !existsSync(given.intentFile)) {
      issues.push({ severity: "error", code: "intent_missing", message: `agent/station.ts passes ${given.intentFile} as intent, but there is no such file. ${existsSync(file) ? "The cases are in agent/intent.yaml: use new URL(\"./intent.yaml\", import.meta.url)." : "Run `substation intent` to create agent/intent.yaml, or leave intent out."}` });
    } else if (!given.intentFile && existsSync(file)) {
      issues.push({ severity: "error", code: "intent_unused", message: "agent/intent.yaml exists, but agent/station.ts does not pass it, so the agent never sees its cases. Add intent: new URL(\"./intent.yaml\", import.meta.url) to new Substation." });
    }
  }
  // The intent file: its cases must name tools, arguments and results the app can produce.
  let intent: AppReport["intent"];
  let cases: Intent | undefined;
  if (existsSync(intentFile(dir)) && !rejected.size) {
    try {
      const parsed = (cases = loadIntent(intentFile(dir)));
      issues.push(...validateIntent(parsed, interactions));
      intent = Object.entries(parsed).map(([type, e]) => ({ type, cases: e.cases.length, runs: e.cases.reduce((n, c) => n + c.try.length, 0) }));
    } catch (err) {
      issues.push({ severity: "error", code: "intent_invalid", message: (err as Error).message });
    }
  }
  // The page and the server must record what the interactions wait for.
  if (!rejected.size) issues.push(...checkRecorded(dir, interactions, cases));
  return {
    app: path.basename(path.resolve(dir)),
    interactions: interactions.map((i) => ({
      name: i.name,
      trigger: i.trigger.on,
      context: i.context.map((r) => r?.name),
      // `dynamic`: a policy function decides each call (applied, proposed or refused).
      ...(rejected.has(i.name) ? {} : { tools: toolsFor(i).map((t) => ({ name: t.name, policy: t.policy })) }),
    })),
    ...(intent ? { intent } : {}),
    issues,
  };
}
