/**
 * The three things a developer writes, one helper each (or takes from a kit
 * in @substation-ai/kits, built with the same helpers):
 *   agent/tools.ts       -> defineTool
 *   agent/resolvers.ts     -> defineResolver
 *   agent/interactions.ts  -> defineInteraction
 *
 * Interactions reference tool and resolver objects, never names, so a
 * missing one is a compile error rather than a runtime surprise.
 */
import { z } from "zod";
import type {
  Actor,
  ArtifactRef,
  EventType,
  LogEvent,
  Policy,
  Principal,
  RunRef,
} from "./contract.js";
import { inputJsonSchema } from "./tools.js";

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export interface ToolContext {
  run: RunRef;
  /** The agent, acting on behalf of the human who triggered the run. */
  actor: Actor;
  /** Set when the tool runs because a human approved a proposal: the person approving. */
  approvedBy?: Principal;
}

export interface ToolDefinition<S extends z.ZodType = z.ZodType, O = unknown> {
  readonly kind: "tool";
  /** Tool name the agent sees, snake_case, e.g. `propose_edit`. */
  name: string;
  /** What the tool does, written for the agent. With a policy function, say what can happen (proposed, applied, refused). */
  description: string;
  /** `z.object({...})` of JSON types. A top-level `rationale: string` becomes the proposal's rationale. */
  input: S;
  /** Which artifact the call acts on; the UI renders results there. */
  target: (input: z.infer<S>) => ArtifactRef;
  /**
   * The artifact the target belongs to, when a page watches that instead: the
   * document a thread is on, the quote a step is part of. The engine records
   * the change with `meta.target` set to it, as apps do for people's changes,
   * so one watch sees both.
   */
  within?: (input: z.infer<S>) => ArtifactRef | undefined;
  /**
   * How a call reads to people, e.g. `(i) => \`${i.edits.length} edits to §7\``.
   * The engine stores it with the call, and the UI lists the run's changes by
   * it. Default: the tool name and its target.
   */
  label?: (input: z.infer<S>) => string;
  policy: Policy<z.infer<S>>;
  /**
   * The tool only reads (e.g. `read_document`): the engine records the call
   * in the run's detail but logs no event, because reads are not changes.
   * Its policy cannot be `propose`.
   */
  readOnly?: boolean;
  /**
   * Optional precondition against current app data, e.g. "every quoted passage
   * exists exactly once". Throw an Error whose message states the fix when it
   * fails. The engine runs it before creating a proposal, so the agent gets the
   * error immediately, and again on approval, where any failure marks the
   * proposal `stale` and stores the message as its `staleReason`.
   */
  check?: (input: z.infer<S>, ctx: ToolContext) => Promise<void> | void;
  /** Runs when policy is `auto`, or when a human approves a proposal. */
  execute: (input: z.infer<S>, ctx: ToolContext) => Promise<O> | O;
}

/**
 * Throw from `check` or `execute` when the input no longer matches the app's
 * data, e.g. a quoted passage was edited since the agent proposed the change.
 * On approval the engine marks the proposal `stale` instead of failing. (Any
 * error from `check` counts as stale; in `execute` only StaleError does.)
 */
export class StaleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaleError";
  }
}

export function defineTool<S extends z.ZodType, O>(
  def: Omit<ToolDefinition<S, O>, "kind">,
): ToolDefinition<S, O> {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(def.name)) {
    throw new Error(
      `Tool name "${def.name}" must be snake_case and at most 64 characters (e.g. "propose_edit"); agents see it as a tool name.`,
    );
  }
  inputJsonSchema(def.name, def.input);
  if (typeof def.policy !== "function" && !["auto", "propose", "deny"].includes(def.policy as string)) {
    throw new Error(`Tool "${def.name}" has policy ${JSON.stringify(def.policy)}. Use "auto", "propose", "deny" or a function returning one of them.`);
  }
  if (typeof def.policy === "function" && def.policy.constructor.name === "AsyncFunction") {
    throw new Error(`The policy of tool "${def.name}" is an async function, so every call would be refused. Make it a plain function: read what it needs from data that is already loaded.`);
  }
  if (typeof def.target !== "function") {
    throw new Error(`Tool "${def.name}" needs target: a function from its input to the artifact it reads or changes, e.g. target: ({ ticketId }) => \`ticket:\${ticketId}\`.`);
  }
  if (def.readOnly && def.policy === "propose") {
    throw new Error(`Tool "${def.name}" is readOnly, so it cannot be proposed. Use policy "auto" (or a function returning auto or deny).`);
  }
  return { kind: "tool", ...def };
}

// ---------------------------------------------------------------------------
// Context resolvers
// ---------------------------------------------------------------------------

export interface ResolverContext {
  /** The event that triggered the run: the first of `inputs`. */
  trigger: LogEvent;
  /** Every event the run handles, oldest first (several when they were grouped). */
  inputs: LogEvent[];
  /** The human the agent acts for; resolvers must respect their access. */
  onBehalfOf: Actor;
}

export interface ResolverDefinition<T = unknown> {
  readonly kind: "resolver";
  /** Key under which the result appears in the context package, and the heading of its prompt section. */
  name: string;
  resolve: (ctx: ResolverContext) => Promise<T> | T;
  /** How the result reads in the prompt. Default: pretty JSON. */
  render?(value: T): string;
  /** The prompt section's budget in characters; longer text is cut with a note. Default 12 000. */
  maxChars?: number;
}

export function defineResolver<T>(
  def: Omit<ResolverDefinition<T>, "kind">,
): ResolverDefinition<T> {
  return { kind: "resolver", ...def };
}

// ---------------------------------------------------------------------------
// Interactions
// ---------------------------------------------------------------------------

export interface TriggerDefinition {
  /**
   * Event type to react to, `<artifact type>.<change>`, e.g. `comment.created`
   * or `task.assigned`. Only events your app records with `engine.record()`
   * trigger interactions: never the engine's own (`run.*`, `proposal.*`,
   * `approval.*`) and never an agent's changes.
   */
  on: EventType;
  /** Optional filter, e.g. only comments that mention the agent. */
  when?: (event: LogEvent) => boolean;
  /**
   * Which events belong together, e.g. the comment's thread. An event joins a
   * still-queued run of the same interaction and group instead of starting
   * another, and a group runs one at a time. Default: the event's artifact
   * (every event gets its own run).
   */
  group?: (event: LogEvent) => ArtifactRef | undefined;
}

export interface InteractionDefinition {
  readonly kind: "interaction";
  /** Stable name, e.g. `comment.mention`. */
  name: string;
  trigger: TriggerDefinition;
  context: ResolverDefinition[];
  /** The tail prompt: how the agent should interpret this interaction. */
  instructions: string;
  /** Allowed tools. Built-ins (report_progress, finish, request_approval) are added automatically. */
  tools: ToolDefinition[];
}

export function defineInteraction(
  def: Omit<InteractionDefinition, "kind">,
): InteractionDefinition {
  const names = new Set<string>();
  for (const tool of def.tools) {
    if (names.has(tool.name)) {
      throw new Error(
        `Interaction "${def.name}" lists tool "${tool.name}" twice. Remove the duplicate from its tools array.`,
      );
    }
    names.add(tool.name);
  }
  return { kind: "interaction", ...def };
}
