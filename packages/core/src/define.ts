/**
 * The three things a developer writes, one helper each:
 *   agent/actions.ts       -> defineAction
 *   agent/resolvers.ts     -> defineResolver
 *   agent/interactions.ts  -> defineInteraction
 *
 * Interactions reference action and resolver objects, never names, so a
 * missing one is a compile error rather than a runtime surprise.
 */
import { z } from "zod";
import type {
  Actor,
  ArtifactRef,
  EventType,
  LogEvent,
  Policy,
  RunRef,
} from "./contract.js";

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export interface ActionContext {
  run: RunRef;
  /** The agent, acting on behalf of the human who triggered the run. */
  actor: Actor;
}

export interface ActionDefinition<S extends z.ZodType = z.ZodType, O = unknown> {
  readonly kind: "action";
  /** Tool name the agent sees, snake_case, e.g. `propose_edit`. */
  name: string;
  /** What the tool does, written for the agent. */
  description: string;
  input: S;
  /** Which artifact the call acts on; the UI renders results there. */
  target: (input: z.infer<S>) => ArtifactRef;
  policy: Policy<z.infer<S>>;
  /**
   * Optional precondition against current app data, e.g. "every quoted passage
   * exists exactly once". Throw `StaleError` (or any Error) when it fails.
   * The engine runs it before creating a proposal, so the agent gets the error
   * immediately, and again on approval, where a failure marks the proposal stale.
   */
  check?: (input: z.infer<S>) => Promise<void> | void;
  /** Runs when policy is `auto`, or when a human approves a proposal. */
  execute: (input: z.infer<S>, ctx: ActionContext) => Promise<O> | O;
}

/**
 * Throw from `execute` when the input no longer matches the app's data, e.g.
 * a quoted passage was edited since the agent proposed the change. On approval
 * the engine marks the proposal `stale` instead of failing.
 */
export class StaleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaleError";
  }
}

export function defineAction<S extends z.ZodType, O>(
  def: Omit<ActionDefinition<S, O>, "kind">,
): ActionDefinition<S, O> {
  if (!/^[a-z][a-z0-9_]*$/.test(def.name)) {
    throw new Error(
      `Action name "${def.name}" must be snake_case (e.g. "propose_edit"); agents see it as a tool name.`,
    );
  }
  return { kind: "action", ...def };
}

// ---------------------------------------------------------------------------
// Context resolvers
// ---------------------------------------------------------------------------

export interface ResolverContext {
  /** The event that triggered the run. */
  trigger: LogEvent;
  /** The human the agent acts for; resolvers must respect their access. */
  onBehalfOf: Actor;
}

export interface ResolverDefinition<T = unknown> {
  readonly kind: "resolver";
  /** Key under which the result appears in the context package. */
  name: string;
  resolve: (ctx: ResolverContext) => Promise<T> | T;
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
  /** Event type to react to, e.g. `comment.created` or `task.assigned`. */
  on: EventType;
  /** Optional filter, e.g. only comments that mention the agent. */
  when?: (event: LogEvent) => boolean;
}

export interface InteractionDefinition {
  readonly kind: "interaction";
  /** Stable name, e.g. `comment.mention`. */
  name: string;
  trigger: TriggerDefinition;
  context: ResolverDefinition[];
  /** The tail prompt: how the agent should interpret this interaction. */
  instructions: string;
  /** Allowed actions. Built-ins (report_progress, finish) are added automatically. */
  actions: ActionDefinition[];
}

export function defineInteraction(
  def: Omit<InteractionDefinition, "kind">,
): InteractionDefinition {
  const names = new Set<string>();
  for (const action of def.actions) {
    if (names.has(action.name)) {
      throw new Error(
        `Interaction "${def.name}" lists action "${action.name}" twice. Remove the duplicate from its actions array.`,
      );
    }
    names.add(action.name);
  }
  return { kind: "interaction", ...def };
}
