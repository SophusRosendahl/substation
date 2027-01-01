/**
 * Which changes an app's own code records, read from its source: the names its
 * components give `useAgentic`, and those its server passes to `record`.
 * `substation check` compares them with the triggers, so renaming or removing
 * a change in a component does not leave the agent asleep and the evals
 * testing something people can no longer do.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { InteractionDefinition, RegistryIssue } from "@substation-ai/core";
import type { Intent } from "./intent.js";

/** One `useAgentic(ref, changes)` in the page. */
interface PageCall {
  file: string;
  /** The artifact type of `ref`; undefined when the source does not say (e.g. a ref passed in). */
  type: string | undefined;
  /** The change names; undefined when the source does not list them (e.g. an object built elsewhere). */
  changes: string[] | undefined;
}

const SKIP = /^(\..*|node_modules|dist.*|build|data|tests?|__tests__)$/;
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    if (SKIP.test(f.name)) return [];
    const at = path.join(dir, f.name);
    return f.isDirectory() ? sourceFiles(at) : /(?<!\.d|\.test|\.spec)\.[mc]?[jt]sx?$/.test(f.name) ? [at] : [];
  });
}

const STRING = /`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/;
const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?\*\//;
/** The source without its comments; strings stay as they are. */
const withoutComments = (source: string) => source.replace(new RegExp(`${STRING.source}|${COMMENT.source}`, "g"), (m) => (m.startsWith("/") ? " " : m));

/** The comma-separated parts from `start` up to the bracket that closes them, leaving nested brackets and strings whole. */
function partsFrom(source: string, start: number): string[] {
  const parts = [""];
  let depth = 0;
  for (const [token] of source.slice(start).matchAll(new RegExp(`${STRING.source}|[\\s\\S]`, "g"))) {
    if ("([{".includes(token)) depth++;
    else if (")]}".includes(token) && depth-- === 0) break;
    if (token === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += token;
  }
  return parts.map((p) => p.trim()).filter(Boolean);
}

function pageCalls(file: string, source: string): PageCall[] {
  return [...source.matchAll(/\buseAgentic\s*(?:<[^()]*>)?\(/g)].map((call) => {
    const [ref = "", changes = "{}"] = partsFrom(source, call.index + call[0].length);
    const typeIn = (text: string) => /^["'`]([a-z][\w-]*):/.exec(text)?.[1];
    const name = /^[A-Za-z_$][\w$]*$/.test(ref) ? ref.replaceAll("$", "\\$") : undefined;
    const type = typeIn(ref) ?? (name && typeIn(new RegExp(`\\bconst ${name}\\b[^=]*=\\s*([^;\\n]*)`).exec(source)?.[1] ?? ""));
    if (!changes.startsWith("{")) return { file, type, changes: undefined };
    const keys = partsFrom(changes, 1).map((p) => /^(?:async\s+)?["']?([A-Za-z_]\w*)["']?\s*(?:[:(]|$)/.exec(p)?.[1]);
    return { file, type, changes: keys.every((k) => k !== undefined) ? (keys as string[]) : undefined };
  });
}

/** Triggers nothing in the app records: after a rename in a component an error, otherwise a warning. */
export function checkRecorded(dir: string, interactions: InteractionDefinition[], intent: Intent = {}): RegistryIssue[] {
  const files = sourceFiles(dir).map((file) => ({ file: path.relative(dir, file), source: withoutComments(readFileSync(file, "utf8")) }));
  const calls = files.flatMap(({ file, source }) => pageCalls(file, source));
  const triggers = new Set(interactions.map((i) => i.trigger.on));
  const triggersFile = path.join("agent", "interactions.ts"); // it names the changes it waits for; that records none
  const usesKits = files.some(({ source }) => source.includes("@substation-ai/kits")); // a kit records its own changes

  return [...triggers].flatMap((on): RegistryIssue[] => {
    const dot = on.indexOf(".");
    const [type, change] = [on.slice(0, dot), on.slice(dot + 1)];
    const page = calls.filter((c) => c.type === undefined || c.type === type);
    // What the source leaves open counts as recorded: an issue is only raised on what it says.
    if (page.some((c) => !c.changes || c.changes.includes(change))) return [];
    if (files.some(({ file, source }) => file !== triggersFile && new RegExp(`(["'\`])${change}\\1`).test(source))) return [];

    const names = interactions.filter((i) => i.trigger.on === on).map((i) => `"${i.name}"`).join(", ");
    const cases = intent[type + "." + change]?.cases ?? [];
    const evals = cases.length ? ` ${cases.length === 1 ? "One case" : `${cases.length} cases`} in agent/intent.yaml no longer ${cases.length === 1 ? "fits" : "fit"} the app: ${cases.map((c) => `"${c.input}"`).join(", ")}.` : "";
    // A component records a change of this item that no interaction is on: the old name's new one.
    const renamed = page.flatMap((c) => (c.type ? c.changes! : []).filter((name) => !triggers.has(`${type}.${name}`)).map((name) => ({ file: c.file, on: `${type}.${name}` })))[0];
    if (renamed) {
      return [{ severity: "error", code: "change_renamed", message: `${renamed.file} records "${renamed.on}", but ${names} waits for "${on}", which nothing in the app records: the agent does not wake.${evals} Use one name: "${renamed.on}" in trigger.on and agent/intent.yaml, or "${change}" in useAgentic.` }];
    }
    if (usesKits) return [];
    return [{ severity: "warning", code: "change_not_recorded", message: `Nothing in the app records "${on}", which ${names} waits for.${evals} Record it with useAgentic in the component that makes the change, or delete the interaction and its cases. (Recorded from outside the app, over HTTP? Then this is fine.)` }];
  });
}
