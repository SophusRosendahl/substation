/**
 * Registry validation for every app under examples/: loads agent/interactions.ts,
 * agent/actions.ts (its actions, and those of the kits it exports) and agent/os.ts (the AgentOS), validates them and prints JSON, then a
 * one-line summary on stderr. Exit code 1 on errors.
 * Runs against a throwaway data dir so it never touches app data.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { toolsFor, validateRegistry, type ActionDefinition, type InteractionDefinition, type RegistryIssue } from "@substation/core";
import type { AgentOS } from "@substation/engine";

const dataDir = (process.env.SUBSTATION_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "substation-check-")));
const root = path.resolve(import.meta.dirname, "..");
const apps = readdirSync(path.join(root, "examples")).filter((d) => existsSync(path.join(root, "examples", d, "agent", "interactions.ts")));

const report = [];
const all: (RegistryIssue & { app: string })[] = [];
for (const app of apps) {
  const dir = path.join(root, "examples", app, "agent");
  const issues: RegistryIssue[] = [];
  const load = async (file: string) => (existsSync(path.join(dir, file)) ? await import(pathToFileURL(path.join(dir, file)).href) : {});
  const interactions = Object.values(await load("interactions.ts")).filter(
    (v): v is InteractionDefinition => (v as InteractionDefinition)?.kind === "interaction",
  );
  // Actions exported from actions.ts, and those of the kits it exports (e.g. `docs.proposeEdit`), with where they come from.
  const isAction = (v: unknown): v is ActionDefinition => (v as ActionDefinition)?.kind === "action";
  const actions = Object.entries(await load("actions.ts")).flatMap(([name, v]) =>
    isAction(v) ? [{ action: v, from: name }] : v && typeof v === "object" ? Object.entries(v).filter(([, a]) => isAction(a)).map(([key, a]) => ({ action: a as ActionDefinition, from: `${name}.${key}` })) : [],
  );
  const registryIssues = validateRegistry(interactions);
  issues.push(...registryIssues);
  // toolsFor throws for an interaction the registry rejects; those errors are already in issues.
  const rejected = new Set(registryIssues.filter((i) => i.severity === "error").map((i) => i.interaction));
  const used = new Set(interactions.flatMap((i) => i.actions));
  for (const { action, from } of actions) {
    if (!used.has(action)) {
      issues.push({ severity: "warning", code: "unused_action", action: action.name, message: `Action "${action.name}" (${from} in agent/actions.ts) is not listed by any interaction. Add ${from} to an interaction's actions, or delete it.` });
    }
  }
  if (!interactions.length) {
    issues.push({ severity: "warning", code: "no_interactions", message: `No interactions exported from examples/${app}/agent/interactions.ts. Export them with \`export const x = defineInteraction(...)\`.` });
  }
  // Only the OS runs interactions. Its engine throws on an invalid registry, so load it once the exports are valid.
  if (!rejected.size) {
    const os = (await load("os.ts")).os as AgentOS | undefined;
    const engine = os?.engine;
    if (!engine?.interactions) {
      issues.push({ severity: "error", code: "not_registered", message: `examples/${app}/agent/os.ts must export the OS: \`export const os = new AgentOS({ interactions: Object.values(interactions), api })\`. Without it no interaction runs.` });
    } else {
      const registered = new Set(engine.interactions.map((i) => i.name));
      for (const i of interactions.filter((i) => !registered.has(i.name))) {
        issues.push({ severity: "error", code: "not_registered", interaction: i.name, message: `Interaction "${i.name}" is exported from agent/interactions.ts but agent/os.ts does not pass it to new AgentOS, so it never runs. Add it to the OS's interactions.` });
      }
      engine.close();
    }
  }
  all.push(...issues.map((i) => ({ ...i, app })));
  report.push({
    app,
    interactions: interactions.map((i) => ({
      name: i.name,
      trigger: i.trigger.on,
      context: i.context.map((r) => r?.name),
      // `dynamic`: a policy function decides each call (applied, proposed or refused).
      ...(rejected.has(i.name) ? {} : { tools: toolsFor(i).map((t) => ({ name: t.name, policy: t.policy })) }),
    })),
    issues,
  });
}
const errors = all.filter((i) => i.severity === "error").length;
const warnings = all.length - errors;
console.log(JSON.stringify({ ok: errors === 0, apps: report }, null, 2));
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const details = all.map((i) => `${i.severity} ${i.code} (${i.app}): ${i.message}`).join(" ");
console.error(`check: ${errors ? "failed" : "ok"}, ${count(errors, "error")}, ${count(warnings, "warning")}${details ? `. ${details}` : ""}`);
rmSync(dataDir, { recursive: true, force: true });
process.exit(errors ? 1 : 0);
