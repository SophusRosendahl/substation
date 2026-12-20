/**
 * The prompt compiler (docs/BRIEF-agent-interface.md §1, §3). The engine runs
 * it when a run is claimed and sends the result in the context package, so
 * every harness, in any language, gives the model the same text.
 */
import type { CompiledPrompt, Continuation, LogEvent, Principal, PromptCut } from "./contract.js";
import type { ResolverDefinition } from "./define.js";

/** A context section's budget when its resolver sets none, in characters. */
export const DEFAULT_MAX_CHARS = 12_000;

/** A name for prompts: one line, so it can't start a heading or pose as instructions. */
const oneLine = (text: string) => text.replace(/[\r\n\t]+/g, " ").trim();

/** Text written by people or by an earlier run, as a block quote: no line of it can pass for a heading or an instruction. */
const quote = (text: string) =>
  text
    // Every line break a model might honour, so no line escapes the quote.
    .split(/\r\n|[\r\n\u0085\u2028\u2029]/)
    .map((line) => `> ${line}`)
    .join("\n");

export interface PromptInput {
  onBehalfOf: Principal;
  instructions: string;
  /** The interaction's resolvers, in order, with what each returned. */
  sections: { resolver: ResolverDefinition; value: unknown }[];
  /** The events the run handles, oldest first. */
  inputs: LogEvent[];
  continuation?: Continuation;
  /** The harness's own "ask the user" tool, if it named one at claim. */
  ask?: string;
}

/** One context section: the resolver's `render`, or pretty JSON; cut to its budget. */
export function renderSection(resolver: ResolverDefinition, value: unknown): { text: string; cut?: number } {
  let text: string;
  if (resolver.render) {
    try {
      text = resolver.render(value);
    } catch (err) {
      throw new Error(`Resolver "${resolver.name}": render threw (${(err as Error).message}). Fix render where the resolver is defined (agent/resolvers.ts, or the kit that made it).`);
    }
  } else {
    text = JSON.stringify(value ?? null, null, 2);
  }
  const max = resolver.maxChars ?? DEFAULT_MAX_CHARS;
  if (text.length <= max) return { text };
  const cut = text.length - max;
  return { text: `${text.slice(0, max)}\n[… ${cut} more characters cut. Use a read tool for the rest.]`, cut };
}

function askSection(name: string, ask: string | undefined): string {
  return ask
    ? `If you need a decision from ${name} before you act, ask with ${ask}. The answer comes back as its result; carry on in this run.`
    : `If you need a decision from ${name} before you act, ask with request_approval, then call finish with outcome needs_input. The answer starts a new run that continues your work.`;
}

function continuationSection(c: Continuation): string {
  const a = c.approval.answer;
  const who = oneLine(a?.by.name ?? a?.by.id ?? "The user");
  const summary = c.previousRun.summary ? ` (summary: ${JSON.stringify(c.previousRun.summary)})` : "";
  const lines = [
    "## Continuation",
    `This run continues run ${c.previousRun.id}${summary}. Earlier tool results are not included; read again what you need.`,
    "You asked:",
    quote(c.approval.question),
  ];
  // A choice is one of the options the agent wrote; free text is quoted.
  if (a?.choice) lines.push(`${who} answered: ${JSON.stringify(a.choice)}.`);
  if (a?.text) lines.push(a.choice ? "With this note:" : `${who} answered:`, quote(a.text));
  lines.push("Carry on with the work accordingly. Do not ask the same question again.");
  return lines.join("\n");
}

/** One input as a line: when, who, what changed, and the event's meta (small scalars only). */
export function describeInput(e: LogEvent): string {
  const who = oneLine(e.actor.name ?? e.actor.id);
  const meta = Object.entries(e.meta ?? {})
    .map(([k, v]) => `${k}=${oneLine(String(v))}`)
    .join(", ");
  const type = `${e.artifact.slice(0, e.artifact.lastIndexOf(":"))}.${e.change}`;
  const ref = e.ref ? ` · ref=${oneLine(e.ref)}` : "";
  return `- ${e.ts} · ${who} (${e.actor.kind}) · ${type} · ${e.artifact}${ref}${meta ? ` · ${meta}` : ""}`;
}

/**
 * The text of a finish refused because new input arrived: the new events, and
 * the context sections that changed since the run's prompt was compiled.
 */
export function compileNewInput(input: { inputs: LogEvent[]; sections: { resolver: ResolverDefinition; value: unknown }[]; unchanged?: (text: string) => boolean }): string {
  const n = input.inputs.length;
  const changed = input.sections
    .map(({ resolver, value }) => ({ name: resolver.name, text: renderSection(resolver, value).text }))
    .filter((s) => !input.unchanged?.(s.text));
  return [
    `Not finished: ${n > 1 ? `${n} new events` : "a new event"} arrived while you worked. Handle ${n > 1 ? "them" : "it"} in this run too, then call finish again.`,
    "",
    "## New input",
    ...input.inputs.map(describeInput),
    "",
    ...(changed.length ? ["## Context, updated", ...changed.map((s) => `### ${s.name}\n${s.text}`)] : ["The context has not changed otherwise."]),
  ].join("\n");
}

export function compilePrompt(input: PromptInput): CompiledPrompt {
  const name = oneLine(input.onBehalfOf.name ?? input.onBehalfOf.id);
  const cuts: PromptCut[] = [];
  const context = input.sections.map(({ resolver, value }) => {
    const { text, cut } = renderSection(resolver, value);
    if (cut) cuts.push({ section: resolver.name, chars: cut });
    return `### ${resolver.name}\n${text}`;
  });
  const system = [
    `You are an agent working inside an app, acting on behalf of ${name}.`,
    "Use only the tools you are given. Call report_progress with a short status line when you start a new part of the work (e.g. reading, then editing), not before every tool call.",
    "A tool result that starts with \"Proposal\" means a person must approve the change first; \"Denied\" means it was refused; an error says what to fix. Any other result means the call went through, and shows its output.",
    "If you are asked for something your tools or the app's rules do not allow, do not quietly do something else: do what is allowed, and say plainly what you could not do and why.",
    "When you are done, call finish with an outcome and a one-sentence summary: done when you did what you could, even if part was refused; failed only when you could do none of it.",
    "",
    "## Instructions",
    input.instructions,
    "",
    "## Asking the user",
    askSection(name, input.ask),
    "",
    "## Context",
    ...context,
    ...(input.continuation ? ["", continuationSection(input.continuation)] : []),
  ].join("\n");

  const n = input.inputs.length;
  const user = [
    "## Input",
    n > 1 ? `${n} events, oldest first. Handle all of them in this run.` : "The event that started this run:",
    ...input.inputs.map(describeInput),
    "",
    input.continuation
      ? "This run continues earlier work: see Continuation in your instructions."
      : "What it asks is in the context: start from the request there, and handle it now.",
  ].join("\n");

  return { system, user, ...(cuts.length ? { cuts } : {}) };
}
