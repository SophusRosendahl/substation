/**
 * `substation intent`: writes or refreshes an app's agent/intent.yaml. The
 * input types and, under `allowed`, each tool with its arguments are
 * generated from the app's interactions; `via`, `on` and the cases are the
 * developer's and are never changed.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { InteractionDefinition } from "@substation-ai/core";
import { Document, isMap, parseDocument, YAMLMap, type Scalar } from "yaml";
import { allowedFor } from "./intent.js";

const HEADER = [
  " What the agent should do, by example. One file, read twice: the agent's instructions",
  " are written from these cases, and `substation eval` plays them on the model.",
  "",
  " For each input type (generated), add cases: a specific input and the right output.",
  "   input   what a person writes. {name} is a placeholder.",
  "   output  the calls you expect, from `allowed`, with the arguments that matter,",
  "           each with result: applied (default), proposed or refused. `- ask` is a question to the person.",
  "   note    what else the agent should know for this case.",
  "   try     values for the placeholders: each row is one run of the eval.",
  " via and on say how the page makes the change, so the eval can make it too:",
  '   via: POST /api/tickets/{ticket}/comments      on: "ticket:{ticket}"',
  ' With another body than { body: "{input}" }:     via: { POST /api/quotes: { request: "{input}" } }',
  " A case can start further along: given lists the requests that come first, and the case has its own via and on.",
  "",
  " `substation intent` refreshes `allowed`; it never changes what you wrote.",
  " `substation check` checks this file; `substation eval` runs it.",
].join("\n");

/** The app's interactions: every export of agent/interactions.ts. */
export async function loadInteractions(dir: string): Promise<InteractionDefinition[]> {
  const file = path.join(dir, "agent", "interactions.ts");
  if (!existsSync(file)) return [];
  return Object.values(await import(pathToFileURL(file).href)).filter((v): v is InteractionDefinition => (v as InteractionDefinition)?.kind === "interaction");
}

export const intentFile = (dir: string) => path.join(dir, "agent", "intent.yaml");

/** Writes or refreshes the app's intent file. Returns what changed. */
export async function writeIntent(dir: string): Promise<{ file: string; created: boolean; added: string[]; inputs: { type: string; tools: number; cases: number }[] }> {
  const file = intentFile(dir);
  const interactions = await loadInteractions(dir);
  const created = !existsSync(file);
  const doc = created ? new Document({}) : parseDocument(readFileSync(file, "utf8"));
  if (doc.errors.length) throw new Error(`${file}: ${doc.errors[0]!.message}. Fix the YAML, then run \`substation intent\` again.`);
  if (!isMap(doc.contents)) doc.contents = new YAMLMap() as never;
  if (created) doc.commentBefore = HEADER;
  const added: string[] = [];
  const inputs: { type: string; tools: number; cases: number }[] = [];
  for (const type of [...new Set(interactions.map((i) => i.trigger.on))]) {
    const allowed = Object.fromEntries(Object.entries(allowedFor(type, interactions)).map(([tool, t]) => [tool, t.arguments]));
    if (!doc.has(type)) {
      added.push(type);
      const names = interactions.filter((i) => i.trigger.on === type).map((i) => i.name);
      const pair = doc.createPair(type, { via: "", on: "", allowed, cases: [] });
      const key = pair.key as Scalar;
      key.spaceBefore = true;
      key.commentBefore = ` What wakes ${names.join(", ")}.`;
      (doc.contents as unknown as YAMLMap).items.push(pair as never);
    } else {
      doc.setIn([type, "allowed"], doc.createNode(allowed));
    }
    const cases = doc.getIn([type, "cases"]) as { items?: unknown[] } | undefined;
    inputs.push({ type, tools: Object.keys(allowed).length, cases: cases?.items?.length ?? 0 });
  }
  // The tools and their arguments read best on one line each.
  for (const { type } of inputs) {
    const allowed = doc.getIn([type, "allowed"]);
    if (isMap(allowed)) for (const pair of allowed.items) if (isMap(pair.value)) pair.value.flow = true;
  }
  writeFileSync(file, doc.toString({ lineWidth: 0 }));
  return { file, created, added, inputs };
}
