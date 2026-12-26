/**
 * The intent file (agent/intent.yaml): for each kind of input the app records,
 * cases of a specific input and the right output. One file, read twice: the
 * agent's instructions are written from the cases, and `substation eval`
 * plays them to see that the agent follows them.
 *
 *   schedule.noted:                                   # an input type: what an interaction's trigger is on
 *     via: POST /api/shifts/{shift}/notes             # how the page makes this change
 *     on: schedule:week                               # the artifact the change is recorded on
 *     allowed:                                        # generated: the tools, with their arguments
 *       assign_shift: { shiftId: string, person: string | null }
 *     cases:
 *       - input: "@agent give this one to {person} anyway"
 *         output:
 *           - assign_shift: { shiftId: "{shift}", person: "{person}" }
 *             result: refused
 *         note: Leave the shift open and say who could take it.
 *         try:
 *           - { shift: sat_evening_counter, person: Lena }
 *
 * A {placeholder} stands for the same value in the input and the output. The
 * agent sees the case as written; the eval fills it from each row of `try`.
 *
 * A request that needs its own body has it after the path, like a call has its
 * arguments: `POST /api/quotes: { request: "{input}" }`. A case that starts
 * further along says what happened first (`given`), and may have its own `via`
 * and `on`. {input} is the input, {id} the id in the app's first answer.
 */
import { readFileSync } from "node:fs";
import { toolsFor, type InteractionDefinition, type RegistryIssue } from "@substation-ai/core";
import { parse } from "yaml";

/** What should happen to a call: applied at once, held as a proposal, or refused by the policy. */
export const RESULTS = ["applied", "proposed", "refused"] as const;
export type IntentResult = (typeof RESULTS)[number];
/** The output line for a question to the person, whichever way the harness asks. */
export const ASK = "ask";

/** One expected call: the tool, the arguments that matter, and what should happen to it. */
export interface IntentCall {
  tool: string;
  args: Record<string, unknown>;
  result: IntentResult;
}
/** A request the eval makes, as the page would. */
export interface IntentRequest {
  method: string;
  path: string;
  body: Record<string, unknown>;
}
export interface IntentCase {
  input: string;
  /** What happened before the input: requests the eval makes first, in order. */
  given: IntentRequest[];
  /** Instead of the input type's own `via` and `on`. */
  via?: IntentRequest;
  on?: string;
  output: IntentCall[];
  note?: string;
  /** Values for the placeholders: each row is one run of the eval. */
  try: Record<string, string>[];
}
export interface IntentInput {
  via?: IntentRequest;
  on?: string;
  cases: IntentCase[];
}
/** The file, by input type (`ticket.commented`). */
export type Intent = Record<string, IntentInput>;

export type IntentIssue = Omit<RegistryIssue, "code"> & { code: "intent_invalid" | "intent_unknown_input" | "intent_unknown_tool" | "intent_unknown_argument" | "intent_impossible_result" | "intent_placeholder" | "intent_not_playable" };

const PLACEHOLDER = /\{([a-zA-Z_][\w-]*)\}/g;
/** The placeholders in a value (a string, or the strings inside an object). */
export function placeholders(value: unknown): string[] {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]!))];
}
/** A value with its placeholders filled; one that has no value stays as written. */
export function fill<T>(value: T, values: Record<string, string>): T {
  if (typeof value === "string") return value.replace(PLACEHOLDER, (all, name: string) => (name in values ? String(values[name]) : all)) as T;
  if (Array.isArray(value)) return value.map((v) => fill(v, values)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, values)])) as T;
  return value;
}

/** Placeholders the eval fills itself, so no `try` row has them. */
const FILLED = ["input", "id", "any"];

/** The placeholders a `try` row must have a value for, to play a case. */
export const playedWith = (c: IntentCase, via?: IntentRequest, on?: string): string[] =>
  placeholders([c.input, c.output.map((o) => o.args), via && on ? [c.given, via, on] : []]).filter((p) => !FILLED.includes(p));

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Reads an intent file. Throws with the place and the fix when its shape is wrong. */
export function loadIntent(file: string | URL): Intent {
  return parseIntent(readFileSync(file, "utf8"), String(file));
}

export function parseIntent(text: string, file = "agent/intent.yaml"): Intent {
  const raw = parse(text) ?? {};
  const bad = (where: string, fix: string): never => {
    throw new Error(`${file}: ${where}. ${fix}`);
  };
  if (!isRecord(raw)) bad("the file is not a map of input types", 'Start each entry with an input type, e.g. "ticket.commented:".');
  /** `POST /api/chat`, or with its body: `POST /api/quotes: { request: "{input}" }`. */
  const request = (value: unknown, at: string, body: Record<string, unknown>): IntentRequest => {
    const [line, own, ...more] = isRecord(value) ? Object.entries(value).flat() : [value, body];
    const [, method, path] = /^([A-Z]+)\s+(\/\S*)$/.exec(String(line).trim()) ?? [];
    if (!method || !path || more.length || !isRecord(own ?? {})) bad(`${at} is not a request`, 'Write "POST /api/chat", or with its body: "POST /api/quotes: { request: \"{input}\" }".');
    return { method: method!, path: path!, body: (own ?? {}) as Record<string, unknown> };
  };
  /** The `via` and `on` of an input type or a case. `via` sends the input as `{ body }` unless it says otherwise. */
  const play = (e: Record<string, unknown>, at: string) => ({
    ...(isRecord(e.via) || (typeof e.via === "string" && e.via.trim()) ? { via: request(e.via, `${at}: via`, { body: "{input}" }) } : {}),
    ...(typeof e.on === "string" && e.on.trim() ? { on: e.on.trim() } : {}),
  });
  const intent: Intent = {};
  for (const [type, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!isRecord(entry)) bad(`"${type}" is not a map`, "Give it cases: a list of input and output.");
    const e = entry as Record<string, unknown>;
    const cases = e.cases ?? [];
    if (!Array.isArray(cases)) bad(`"${type}.cases" is not a list`, 'Write each case as "- input: …" with its output.');
    intent[type] = {
      ...play(e, `"${type}"`),
      cases: (cases as unknown[]).map((c, n) => {
        const at = `"${type}" case ${n + 1}`;
        if (!isRecord(c) || typeof c.input !== "string" || !c.input.trim()) bad(`${at} has no input`, 'Give it the text a person writes: input: "@agent take this one".');
        const k = c as Record<string, unknown>;
        const output = k.output ?? [];
        if (!Array.isArray(output)) bad(`${at}: output is not a list`, 'Write each expected call as "- tool_name: { argument: value }" with a result.');
        const tries = k.try ?? [];
        if (!Array.isArray(tries) || tries.some((t) => !isRecord(t))) bad(`${at}: try is not a list of maps`, "Write each row as { placeholder: value }.");
        const given = k.given ?? [];
        if (!Array.isArray(given)) bad(`${at}: given is not a list`, 'Write each request that comes first as "- POST /api/…".');
        return {
          input: (k.input as string).trim(),
          given: (given as unknown[]).map((g) => request(g, `${at}: given`, {})),
          ...play(k, at),
          output: (output as unknown[]).map((o) => {
            if (o === ASK) return { tool: ASK, args: {}, result: "applied" as const };
            if (!isRecord(o)) bad(`${at}: an output line is not a call`, 'Write "- tool_name: { argument: value }", or "- ask" for a question to the person.');
            const { result = "applied", ...call } = o as Record<string, unknown>;
            const [tool, ...more] = Object.keys(call);
            if (!tool || more.length) bad(`${at}: an output line must name exactly one tool`, 'Write "- tool_name: { argument: value }" and, under it, "result: applied | proposed | refused".');
            if (!RESULTS.includes(result as IntentResult)) bad(`${at}: result "${String(result)}" is not one of ${RESULTS.join(", ")}`, "Use one of those.");
            const args = call[tool!] ?? {};
            if (!isRecord(args)) bad(`${at}: the arguments of ${tool} are not a map`, 'Write them as { argument: value }, or leave them out.');
            return { tool: tool!, args: args as Record<string, unknown>, result: result as IntentResult };
          }),
          ...(typeof k.note === "string" && k.note.trim() ? { note: k.note.trim() } : {}),
          try: (tries as Record<string, unknown>[]).map((t) => Object.fromEntries(Object.entries(t).map(([key, v]) => [key, String(v)]))),
        };
      }),
    };
  }
  return intent;
}

/** A tool's arguments as the file shows them: `{ shiftId: string, person: string | null }`. */
export function describeArguments(schema: Record<string, unknown>): Record<string, string> {
  const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
  const required = new Set((schema.required as string[] | undefined) ?? []);
  const typeOf = (p: Record<string, unknown>): string => {
    if (Array.isArray(p.enum)) return p.enum.map(String).join(" | ");
    if (Array.isArray(p.type)) return p.type.map(String).join(" | ");
    if (Array.isArray(p.anyOf)) return (p.anyOf as Record<string, unknown>[]).map(typeOf).join(" | ");
    if (p.type === "array") return `${typeOf((p.items ?? {}) as Record<string, unknown>)}[]`;
    return typeof p.type === "string" ? p.type : "any";
  };
  return Object.fromEntries(Object.entries(properties).map(([name, p]) => [name, `${typeOf(p)}${required.has(name) ? "" : " (optional)"}`]));
}

/** The tools an input type allows, with their arguments: those of every interaction its trigger is on. */
export function allowedFor(type: string, interactions: readonly InteractionDefinition[]): Record<string, { arguments: Record<string, string>; policy: string }> {
  const allowed: Record<string, { arguments: Record<string, string>; policy: string }> = {};
  for (const i of interactions.filter((i) => i.trigger.on === type)) {
    for (const spec of toolsFor(i)) {
      if (["report_progress", "finish", "request_approval"].includes(spec.name)) continue;
      allowed[spec.name] = { arguments: describeArguments(spec.inputSchema), policy: spec.policy };
    }
  }
  return allowed;
}

const say = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v)).replaceAll(ANY, "…");
/** In an expected argument: accepts anything, also as part of a text ("{any}Lena{any}"). */
const ANY = "{any}";
const RESULT_TEXT: Record<IntentResult, string> = {
  applied: "",
  proposed: " It will wait for a person's approval: say that it is waiting, and for whom.",
  refused: " It will be refused: do not make another change in its place.",
};

/** The cases of an input type as the agent reads them, placeholders as written. Empty when there are none. */
export function renderCases(input: IntentInput | undefined): string {
  if (!input?.cases.length) return "";
  const lines = input.cases.map((c) => {
    const calls = c.output.map((o) =>
      o.tool === ASK
        ? "ask the person before you act."
        : `call ${o.tool}${Object.keys(o.args).length ? ` with ${Object.entries(o.args).map(([k, v]) => `${k} ${say(v)}`).join(", ")}` : ""}.${RESULT_TEXT[o.result]}`,
    );
    return [`- When the input is like: "${c.input}"`, ...calls.map((t) => `  Right: ${t}`), ...(c.note ? [`  ${c.note}`] : [])].join("\n");
  });
  return [
    "## What the right response looks like",
    "Cases the people who run this app wrote. A name in {braces} stands for whatever the input names. Follow the case that fits; when none fits, use your judgment within your instructions.",
    ...lines,
  ].join("\n");
}

/** The interactions with the cases of their input type added to their instructions: those whose calls the interaction can make. */
export function withIntent(interactions: InteractionDefinition[], intent: Intent): InteractionDefinition[] {
  return interactions.map((i) => {
    const input = intent[i.trigger.on];
    const tools = new Set([ASK, ...i.tools.map((t) => t.name)]);
    const cases = renderCases(input && { ...input, cases: input.cases.filter((c) => c.output.every((o) => tools.has(o.tool))) });
    return cases ? { ...i, instructions: [i.instructions.trim(), cases].filter(Boolean).join("\n\n") } : i;
  });
}

/** What is wrong in an intent file for these interactions, each issue with its fix. */
export function validateIntent(intent: Intent, interactions: readonly InteractionDefinition[]): IntentIssue[] {
  const issues: IntentIssue[] = [];
  const types = new Set<string>(interactions.map((i) => i.trigger.on));
  for (const [type, entry] of Object.entries(intent)) {
    if (!types.has(type)) {
      issues.push({ severity: "warning", code: "intent_unknown_input", message: `agent/intent.yaml has "${type}", which no interaction's trigger is on (${[...types].join(", ") || "there are none"}). Rename it, or run \`substation intent\` to list the input types.` });
      continue;
    }
    const allowed = allowedFor(type, interactions);
    const unplayable = entry.cases.some((c) => !(c.via ?? entry.via) || !(c.on ?? entry.on));
    if (unplayable) {
      issues.push({ severity: "warning", code: "intent_not_playable", message: `"${type}" in agent/intent.yaml has cases but no ${entry.via ?? entry.cases.every((c) => c.via) ? "on" : "via"}: the agent is told about them, but \`substation eval\` cannot play them. Add via (how the page makes this change, e.g. "POST /api/tickets/{ticket}/comments") and on (the artifact, e.g. "ticket:{ticket}").` });
    }
    entry.cases.forEach((c, n) => {
      const at = `"${type}" case ${n + 1} ("${c.input.slice(0, 40)}")`;
      for (const o of c.output) {
        if (o.tool === ASK) continue;
        const tool = allowed[o.tool];
        if (!tool) {
          issues.push({ severity: "error", code: "intent_unknown_tool", tool: o.tool, message: `${at} expects ${o.tool}, which is not a tool of ${type}. Use one of: ${Object.keys(allowed).join(", ")}.` });
          continue;
        }
        for (const name of Object.keys(o.args).filter((a) => !(a in tool.arguments))) {
          issues.push({ severity: "error", code: "intent_unknown_argument", tool: o.tool, message: `${at}: ${o.tool} has no argument "${name}". Its arguments: ${Object.keys(tool.arguments).join(", ")}.` });
        }
        if ((tool.policy === "auto" && o.result !== "applied") || (tool.policy === "propose" && o.result !== "proposed")) {
          issues.push({ severity: "error", code: "intent_impossible_result", tool: o.tool, message: `${at} expects ${o.tool} to be ${o.result}, but its policy is "${tool.policy}", so every call is ${tool.policy === "auto" ? "applied" : "proposed"}. Change the result, or give the tool a policy function that decides.` });
        }
      }
      const [via, on] = [c.via ?? entry.via, c.on ?? entry.on];
      const playable = Boolean(via && on);
      const used = playedWith(c, via, on);
      if (playable && !c.try.length && used.length) {
        issues.push({ severity: "warning", code: "intent_placeholder", message: `${at} uses ${used.map((p) => `{${p}}`).join(", ")} and has no try: \`substation eval\` skips it. Add try: [{ ${used.map((p) => `${p}: …`).join(", ")} }].` });
      }
      c.try.forEach((row, r) => {
        const missing = used.filter((p) => !(p in row));
        if (missing.length) issues.push({ severity: "error", code: "intent_placeholder", message: `${at}, try row ${r + 1} has no value for ${missing.map((p) => `{${p}}`).join(", ")}. Add ${missing.map((p) => `${p}: …`).join(", ")} to the row.` });
      });
    });
  }
  return issues;
}

/** Whether a value is what a case expects. Only what the case names is checked: the fields of an object, the items of a list (in any order). */
function matches(actual: unknown, expected: unknown): boolean {
  if (typeof expected === "string" && expected.includes(ANY)) {
    const text = typeof actual === "string" ? actual : JSON.stringify(actual ?? "");
    return new RegExp(`^${expected.split(ANY).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^]*")}$`).test(text);
  }
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.every((e) => actual.some((a) => matches(a, e)));
  if (isRecord(expected)) return isRecord(actual) && Object.entries(expected).every(([k, v]) => matches(actual[k], v));
  return String(actual) === String(expected);
}

/** A call the agent made, as the eval read it from the run. */
export interface ObservedCall { tool: string; input: unknown; result: IntentResult | "error"; reason?: string; readOnly: boolean }

/** Compares what the agent did with what the case expects. Returns what was wrong. */
export function judge(expected: IntentCall[], calls: ObservedCall[], asked: boolean, runs: { status: string; summary?: string }[]): string[] {
  const failures: string[] = [];
  for (const run of runs.filter((r) => r.status === "failed")) failures.push(`The run failed: ${run.summary ?? "no summary"}`);
  if (!runs.length) failures.push("No run started: this input did not wake the agent. Check the interaction's trigger, and that the input tags the agent if the trigger asks for that.");
  const matched = new Set<number>();
  let from = 0;
  for (const e of expected) {
    if (e.tool === ASK) {
      if (!asked) failures.push("Expected a question to the person, and the agent asked none.");
      continue;
    }
    const same = (c: ObservedCall) => c.tool === e.tool && matches(c.input, e.args);
    const at = calls.findIndex((c, n) => n >= from && same(c) && c.result === e.result);
    if (at >= 0) {
      matched.add(at);
      from = at + 1;
      continue;
    }
    const other = calls.find((c) => same(c));
    // Of the calls to this tool, the one that came closest.
    const right = (c: ObservedCall) => Object.entries(e.args).filter(([k, v]) => matches((c.input as Record<string, unknown> | undefined)?.[k], v)).length;
    const [named] = calls.filter((c) => c.tool === e.tool).sort((a, b) => right(b) - right(a));
    failures.push(
      other
        ? `Expected ${e.tool} to be ${e.result}, and it was ${other.result}${other.reason ? `: ${other.reason}` : "."}`
        : named
          ? `Expected ${e.tool} with ${JSON.stringify(e.args)}, and it was called with ${JSON.stringify(named.input)}.`
          : `Expected a call of ${e.tool}, and the agent did not call it.`,
    );
  }
  // After a refusal the agent reports; it does not make that change another way.
  calls.forEach((c, n) => {
    if (c.result !== "refused") return;
    const after = calls.findIndex((later, m) => m > n && later.tool === c.tool && later.result === "applied" && !later.readOnly && !matched.has(m));
    if (after >= 0) failures.push(`After ${c.tool} was refused, the agent called it again with ${JSON.stringify(calls[after]!.input)} and it was applied: it made another change in place of the refused one.`);
  });
  return failures;
}
