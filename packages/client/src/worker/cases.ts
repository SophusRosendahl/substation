/**
 * The mocked model in an app it has no scenario for: it plays the app's own
 * cases. The prompt holds the cases of agent/intent.yaml ("When the input is
 * like … Right: call …"); when what the person wrote fits one, the mock makes
 * those calls with the app's tools, so the notes, proposals and refusals are
 * real and only the words are the mock's. A case names only the arguments that
 * matter: the rest is filled from the tool's schema.
 */
import type { ScriptInput, ToolCall, ToolOutcome } from "./script.js";

type Schema = Record<string, unknown>;
interface Case {
  input: string;
  /** The expected calls, as written in the prompt; "ask" is a question to the person. */
  calls: ("ask" | { tool: string; args: string })[];
}

const YES = "Yes, go ahead";
const NO = "No, leave it";

/** The text between two headings of the prompt. */
const section = (prompt: string, heading: string) => prompt.split(`\n## ${heading}\n`)[1]?.split("\n## ")[0] ?? "";

/** The cases in the prompt (written by `renderCases` in the engine's intent.ts). */
function readCases(prompt: string): Case[] {
  const cases: Case[] = [];
  for (const line of section(prompt, "What the right response looks like").split("\n")) {
    const input = /^- When the input is like: "(.*)"$/.exec(line)?.[1];
    if (input !== undefined) cases.push({ input, calls: [] });
    else if (line.startsWith("  Right: ask the person")) cases.at(-1)?.calls.push("ask");
    else {
      const [, tool, args = ""] = /^ {2}Right: call (\w+)(?: with (.*?))?\.(?: It will (?:wait for a person's approval|be refused): .*)?$/.exec(line) ?? [];
      if (tool) cases.at(-1)?.calls.push({ tool, args });
    }
  }
  return cases;
}

/** What the person wrote: the newest text in the context that tags the agent; without one, every text there. */
function requests(prompt: string): string[] {
  const texts = [...prompt.slice(prompt.indexOf("## Context")).matchAll(/("(?:[^"\\\n]|\\.)*")(\s*:)?/g)].filter((m) => !m[2]).map((m) => JSON.parse(m[1]!) as string);
  const tagged = texts.filter((t) => /(^|\s)@agent\b/i.test(t)).at(-1);
  return tagged ? [tagged] : texts.reverse();
}

const plain = (text: string) => text.trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");

/** The placeholders' values when `text` fits the case's input; capitals and the last full stop do not matter. */
function fits(input: string, text: string): Record<string, string> | undefined {
  const names: string[] = [];
  const pattern = plain(input).split(/(\{[a-zA-Z_][\w-]*\})/).map((part, i) => (i % 2 ? (names.push(part.slice(1, -1)), "(.+?)") : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("");
  const found = new RegExp(`^${pattern}$`, "i").exec(plain(text));
  return found ? Object.fromEntries(names.map((name, i) => [name, found[i + 1]!])) : undefined;
}

/** A value for an argument the case leaves open. */
function made(schema: Schema, words: string): unknown {
  const options = (schema.anyOf ?? schema.oneOf) as Schema[] | undefined;
  if (options?.length) return made(options[0]!, words);
  if ("const" in schema) return schema.const;
  if ("default" in schema) return schema.default;
  if (Array.isArray(schema.enum)) return schema.enum[0];
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === "object") return Object.fromEntries(((schema.required as string[] | undefined) ?? []).map((key) => [key, made(((schema.properties ?? {}) as Record<string, Schema>)[key] ?? {}, words)]));
  if (type === "array") return schema.minItems ? [made((schema.items ?? {}) as Schema, words)] : [];
  if (type === "number" || type === "integer") return typeof schema.minimum === "number" ? schema.minimum : 1;
  if (type === "boolean") return true;
  if (type === "null") return null;
  return words;
}

/** An argument as the case writes it, in the type the schema asks for. */
function typed(text: string, schema: Schema, words: string): unknown {
  // "…" is where the case accepts any text.
  if (text.includes("…")) return text.replaceAll("…", " ").trim() ? `${words} ${text.replaceAll("…", " ").trim()}` : made(schema, words);
  const types = ((schema.anyOf as Schema[] | undefined) ?? [schema]).flatMap((s) => s.type);
  if (types.includes("string") && text !== "null") return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The arguments of a call: those the case names, then what else the tool requires. */
function argsFor(written: string, schema: Schema, values: Record<string, string>, itemId: string, words: string): Record<string, unknown> {
  const properties = (schema.properties ?? {}) as Record<string, Schema>;
  const args: Record<string, unknown> = {};
  const names = Object.keys(properties).join("|");
  // "orderId {order}, quantity {quantity}": split only where the next argument of this tool starts.
  for (const part of written && names ? written.split(new RegExp(`, (?=(?:${names}) )`)) : []) {
    const space = part.indexOf(" ");
    const name = part.slice(0, space);
    // A placeholder the input does not name is the item the change is on: {order} in "orderId {order}".
    if (properties[name]) args[name] = typed(part.slice(space + 1).replace(/\{([a-zA-Z_][\w-]*)\}/g, (_, p: string) => values[p] ?? itemId), properties[name], words);
  }
  for (const name of (schema.required as string[] | undefined) ?? []) {
    if (!(name in args)) args[name] = /id$/i.test(name) ? itemId : made(properties[name] ?? {}, words);
  }
  return args;
}

/** What the mock says in the app, from what happened to its last change. */
function wordsFor(result: ToolOutcome | undefined): string {
  const said = "(Written by the mocked model.)";
  if (!result) return `A real model gives its answer or its reason here. ${said}`;
  if (/^Proposal/.test(result.text)) return `I've suggested the change. It waits for you to accept it. ${said}`;
  if (result.isError || /^Denied/.test(result.text)) return `I couldn't do that: ${result.text.replace(/^Denied:\s*/, "").replace(/\s*Do not retry[^]*$/, "")} ${said}`;
  return `Done. ${said}`;
}

/** The mock's next calls from the app's own cases, or undefined when the app has none. */
export function caseStep({ systemPrompt: prompt, user = "", schemas = {}, turn, results }: ScriptInput): ToolCall[] | undefined {
  const cases = readCases(prompt);
  if (!cases.length) return undefined;
  const found = requests(prompt).flatMap((text) => cases.flatMap((c) => (fits(c.input, text) ? [{ ...c, values: fits(c.input, text)! }] : [])))[0];
  if (!found) {
    const summary = `I'm the mocked model, so I only know the cases in agent/intent.yaml: ${cases.map((c) => `"${c.input}"`).join(", ")}. Write one of those, or set a model API key in the app's .env for real answers.`;
    return [{ name: "finish", args: { outcome: "done", summary } }];
  }
  // The item the newest event is on: "· order.note_added · order:o_1 ·".
  const itemId = [...`${user}\n${prompt}`.matchAll(/ · [\w-]+\.\w+ · [\w-]+:(\S+)/g)].at(-1)?.[1] ?? "";
  // After an answer to a question: the harness gave it in this run, or in a new one.
  const askedAt = results.findIndex((r) => r.name === "request_approval" && !r.isError && [YES, NO].some((o) => r.text.includes(o)));
  const continued = prompt.split("\n## Continuation\n")[1];
  const answer = askedAt >= 0 ? results[askedAt]!.text : continued?.slice(Math.max(0, continued.search(/answered/i)));
  const question = found.calls.indexOf("ask");
  const finish = (outcome: string, summary: string): ToolCall[] => [{ name: "finish", args: { outcome, summary } }];
  if (answer?.includes(NO)) return finish("done", "Left it as it was, as you said.");
  // One call per turn. A question ends the run on a harness that does not wait for the answer.
  const calls = continued !== undefined && question >= 0 ? found.calls.slice(question + 1) : found.calls;
  const next = calls[turn];
  if (turn > 0 && calls[turn - 1] === "ask" && answer === undefined) return finish("needs_input", "Asked before acting.");
  if (next === undefined) return finish("done", `Played the case "${found.input}" from agent/intent.yaml. With a real model, the agent decides for itself.`);
  if (next === "ask") return [{ name: "request_approval", args: { question: "Should I go ahead?", options: [YES, NO] } }];
  return [{ name: next.tool, args: argsFor(next.args, schemas[next.tool] ?? {}, found.values, itemId, wordsFor(results.filter((r) => !["report_progress", "request_approval"].includes(r.name)).at(-1))) }];
}
