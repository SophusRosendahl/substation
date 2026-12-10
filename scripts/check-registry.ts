/**
 * Registry validation for every app under examples/: loads agent/interactions.ts
 * and agent/actions.ts, validates them and prints JSON. Exit code 1 on errors.
 * Runs against a throwaway data dir so it never touches app data.
 */
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { toolsFor, validateRegistry, type ActionDefinition, type InteractionDefinition, type RegistryIssue } from "@agentos/core";

process.env.AGENTOS_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "agentos-check-"));
const root = path.resolve(import.meta.dirname, "..");
const apps = readdirSync(path.join(root, "examples")).filter((d) => existsSync(path.join(root, "examples", d, "agent", "interactions.ts")));

const report = [];
let errors = 0;
for (const app of apps) {
  const dir = path.join(root, "examples", app, "agent");
  const issues: RegistryIssue[] = [];
  const load = async (file: string) => (existsSync(path.join(dir, file)) ? await import(pathToFileURL(path.join(dir, file)).href) : {});
  const interactions = Object.values(await load("interactions.ts")).filter(
    (v): v is InteractionDefinition => (v as InteractionDefinition)?.kind === "interaction",
  );
  const actions = Object.values(await load("actions.ts")).filter((v): v is ActionDefinition => (v as ActionDefinition)?.kind === "action");
  issues.push(...validateRegistry(interactions));
  const used = new Set(interactions.flatMap((i) => i.actions));
  for (const action of actions) {
    if (!used.has(action)) {
      issues.push({ severity: "warning", code: "unused_action", action: action.name, message: `Action "${action.name}" is defined in agent/actions.ts but no interaction lists it. Add it to an interaction's actions or delete it.` });
    }
  }
  if (!interactions.length) {
    issues.push({ severity: "warning", code: "no_interactions", message: `No interactions exported from examples/${app}/agent/interactions.ts. Export them with \`export const x = defineInteraction(...)\`.` });
  }
  errors += issues.filter((i) => i.severity === "error").length;
  report.push({
    app,
    interactions: interactions.map((i) => ({
      name: i.name,
      trigger: i.trigger.on,
      context: i.context.map((r) => r?.name),
      tools: (() => {
        try {
          return toolsFor(i).map((t) => ({ name: t.name, policy: t.policy }));
        } catch {
          return [];
        }
      })(),
    })),
    issues,
  });
}
console.log(JSON.stringify({ ok: errors === 0, apps: report }, null, 2));
process.exit(errors ? 1 : 0);
