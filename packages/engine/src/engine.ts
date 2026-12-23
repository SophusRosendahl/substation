/**
 * The engine: turns events into runs, serves context packages, applies policy
 * to every tool call, and keeps the event log. Transport-free; `http.ts`
 * exposes it over the HTTP contract.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  StaleError,
  compileNewInput,
  compilePrompt,
  finishInput,
  formatZodError,
  isArtifactRef,
  parseArtifact,
  reportProgressInput,
  requestApprovalInput,
  toolsFor,
  validateRegistry,
  withText,
  type ActionDefinition,
  type Actor,
  type ApprovalAnswer,
  type ApprovalRequest,
  type ArtifactRef,
  type ClaimBody,
  type ContextPackage,
  type EventInput,
  type InteractionDefinition,
  type LogEvent,
  type PolicyVerdict,
  type Principal,
  type Proposal,
  type ProposalStatus,
  type Run,
  type RunDetailEntry,
  type RunStatus,
  type RunView,
  type ToolOutcome,
  type ToolResult,
} from "@agentos/core";
import { z } from "zod";
import type { Storage } from "./storage.js";

/** An error with an HTTP status; the message always states the fix. */
export class EngineError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "EngineError";
  }
}

export interface EngineOptions {
  interactions: InteractionDefinition[];
  storage: Storage;
  /** The agent principal runs act as. Default `{ kind: "agent", id: "agent", name: "Agent" }`. */
  agent?: Principal;
  /** How long `claim` waits for work before returning null. Default 20 s. */
  claimWaitMs?: number;
  /**
   * Run lease. A claimed run with no harness activity (claim, heartbeat, tool
   * call, approval long-poll) for this long is ended: `failed`, or `needs_input`
   * when it was waiting on an approval request, so the answer still continues
   * the work. Covers workers that crashed or were stopped mid-run, so a group is
   * not held for long. The clients' work loops send a heartbeat every 30 s.
   * Default 2 minutes.
   */
  runTimeoutMs?: number;
  /** Where the engine reports problems in app code it calls (e.g. a trigger filter that threw). Default console.warn. */
  log?: (message: string) => void;
}

export type EventListener = (event: LogEvent) => void;

export interface Engine {
  readonly storage: Storage;
  readonly interactions: readonly InteractionDefinition[];
  /** Appends a change to the log, then queues a run for every interaction it triggers. */
  record(input: EventInput): Promise<LogEvent>;
  claim(body: ClaimBody, signal?: AbortSignal): Promise<ContextPackage | null>;
  callTool(runId: string, tool: string, body: { input: unknown; idempotencyKey: string }): Promise<ToolResult>;
  proposals(target: ArtifactRef): Promise<Proposal[]>;
  approve(proposalId: string, by: Principal): Promise<Proposal>;
  reject(proposalId: string, by: Principal): Promise<Proposal>;
  runs(target: ArtifactRef): Promise<RunView[]>;
  run(runId: string): Promise<{ run: RunView; detail: RunDetailEntry[] }>;
  /** Stops a run (queued, running, awaiting or needing input) and expires its open approval requests. */
  cancel(runId: string, by: Principal): Promise<Run>;
  /** The harness is still working on the run: renews its lease. */
  heartbeat(runId: string): Promise<{ status: RunStatus; active: boolean }>;
  /** A harness adapter's native approval hook: create a request for a running run. */
  requestApproval(runId: string, body: { question: string; options?: string[]; target?: ArtifactRef; expiresAt?: string }): Promise<ApprovalRequest>;
  /**
   * Read a request; with `waitMs`, long-poll (max 60 s) until it is answered or
   * expired. A long-poll that returns an answer marks it consumed by the run
   * that asked, so it starts no continuation run.
   */
  approval(approvalId: string, waitMs?: number, signal?: AbortSignal): Promise<ApprovalRequest>;
  approvals(target: ArtifactRef): Promise<ApprovalRequest[]>;
  /** Record a human's answer. A run that already ended `needs_input` gets a continuation run. */
  answer(approvalId: string, answer: ApprovalAnswer): Promise<ApprovalRequest>;
  /** Queues a new run of the same interaction for the same trigger event (used by `npm run replay`). */
  replay(runId: string): Promise<Run>;
  /**
   * Live events for the given artifacts (matching `artifact` or `meta.target`).
   * `onClose` is called if the engine closes first. Returns unsubscribe.
   */
  subscribe(targets: ArtifactRef[], listener: EventListener, onClose?: () => void): () => void;
  /**
   * Calls `listener` with each person's change whose type (`ticket.commented`)
   * no interaction's trigger is on. The Vite plugin uses it in dev to write a
   * starter agent setup for it. Returns unsubscribe.
   */
  onUnmatched(listener: EventListener): () => void;
  /**
   * Starts the interactions an earlier person's change triggers now, e.g. one
   * added after the change was recorded; interactions that already ran for it
   * are skipped. Returns the runs it queued.
   */
  retrigger(seq: number): Promise<Run[]>;
  /**
   * Stops the engine: ends live streams and long polls (pending claims return
   * null), stops the sweeper and closes storage. The Vite plugin calls it when
   * agent/engine.ts is reloaded.
   */
  close(): void;
  /**
   * Hands over to a newer engine on the same log: ends live streams and long
   * polls at once (browsers and workers reconnect to the new engine), lets
   * the calls in progress finish, then closes. AgentOS uses it when `add()`
   * or `tools()` replaces the engine, so a tool call that is running is not
   * cut off and run again on its retry.
   */
  retire(): Promise<void>;
}

const ENDED = new Set<RunStatus>(["done", "failed", "cancelled"]);
const ACTIVE: RunStatus[] = ["running", "awaiting_approval"];
const DECISIONS = new Set(["auto", "propose", "deny"]);
const MAX_WAIT_MS = 60_000;
const MAX_META_STRING = 200;
const SYSTEM: Actor = { kind: "system", id: "engine" };
/** Most events one run handles; more start another run in the same group (BRIEF-agent-interface.md §4). */
const MAX_INPUTS = 10;

const harnessApprovalInput = requestApprovalInput.extend({ expiresAt: z.iso.datetime().optional() });
/** The longest free-text answer; it goes into the continuation's prompt. */
const MAX_ANSWER_CHARS = 4000;
const answerBody = z.object({
  by: z.unknown(),
  choice: z.string().max(200).optional(),
  text: z.string().max(MAX_ANSWER_CHARS).optional(),
});

/** `comment:c_1` -> `comment`; `slack:thread:C1.2` -> `slack:thread`. */
export function artifactType(ref: string): string {
  return parseArtifact(ref as ArtifactRef).type;
}

/** The meta of an agent's change event: the tool, and `target` when the action names the artifact the change belongs to. */
function changeMeta(action: ActionDefinition, input: unknown): Record<string, string> {
  const within = action.within?.(input as never);
  return { tool: action.name, ...(within ? { target: within } : {}) };
}

function assertArtifact(ref: unknown, field: string): asserts ref is ArtifactRef {
  if (!isArtifactRef(ref)) {
    throw new EngineError(
      400,
      `${field} must be an artifact reference "type:id" such as "comment:c_1", got ${JSON.stringify(ref)}.`,
    );
  }
}

function assertPrincipal(by: Principal | undefined, verb: string): asserts by is Principal {
  if (!by?.id || !by.kind) {
    throw new EngineError(400, `by is required: the principal ${verb}, e.g. { kind: "human", id: "u_1" }.`);
  }
}

const zodMessage = formatZodError;

/** JSON with sorted keys, so the same input always gives the same fingerprint. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
const fingerprint = (value: unknown) => createHash("sha256").update(stableJson(value)).digest("base64url").slice(0, 22);

/** A principal as the log keeps it: identity only, never extra fields. Names are one line. */
function principalOf(p: Principal): Principal {
  const out: Principal = { kind: p.kind, id: String(p.id).slice(0, MAX_META_STRING) };
  if (typeof p.name === "string") out.name = p.name.replace(/[\r\n\t]+/g, " ").slice(0, MAX_META_STRING);
  return out;
}

const ACTOR_KINDS: readonly string[] = ["human", "agent", "system"];

function actorOf(a: Actor): Actor {
  return a.onBehalfOf ? { ...principalOf(a), onBehalfOf: principalOf(a.onBehalfOf) } : principalOf(a);
}

function causeOf(c: NonNullable<LogEvent["cause"]>): NonNullable<LogEvent["cause"]> {
  return {
    ...(typeof c.event === "number" ? { event: c.event } : {}),
    ...(typeof c.run === "string" ? { run: c.run.slice(0, MAX_META_STRING) } : {}),
  };
}

/** Engines using each storage: close() closes it with the last one (a Vite reload can reuse an app's storage). */
const storageUsers = new WeakMap<Storage, number>();

const id = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

export function createEngine(options: EngineOptions): Engine {
  const { storage, interactions } = options;
  const issues = validateRegistry(interactions).filter((i) => i.severity === "error");
  if (issues.length) {
    throw new Error(`agentos registry is invalid:\n- ${issues.map((i) => i.message).join("\n- ")}`);
  }
  const agent: Principal = options.agent ?? { kind: "agent", id: "agent", name: "Agent" };
  const claimWaitMs = options.claimWaitMs ?? 20_000;
  const runTimeoutMs = options.runTimeoutMs ?? 2 * 60_000;
  const log = options.log ?? ((message: string) => console.warn(`[agentos] ${message}`));
  const byName = new Map(interactions.map((i) => [i.name, i]));
  storageUsers.set(storage, (storageUsers.get(storage) ?? 0) + 1);
  let closed = false;
  // Retiring: no more waiting (long polls, streams, sweeps), but calls in progress finish before close().
  let retiring = false;
  let active = 0;
  let idle: (() => void) | undefined;
  /** Counts a call in progress, so retire() can wait for it. */
  const tracked = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    active++;
    try {
      return await fn(...args);
    } finally {
      if (!--active) idle?.();
    }
  };

  function assertOpen() {
    if (closed) throw new EngineError(503, "This engine was closed (the dev server reloaded agent/engine.ts). Retry the request.");
  }

  // --- live fan-out ---------------------------------------------------------
  const listeners = new Set<{ targets: Set<string>; fn: EventListener; onClose?: (() => void) | undefined }>();
  const waiters = new Set<() => void>();
  // Counts wake-ups, so a claim that looked for work while one happened looks again instead of sleeping.
  let wakes = 0;
  const wakeClaimers = () => {
    wakes++;
    for (const w of [...waiters]) w();
  };

  async function emit(input: Omit<LogEvent, "seq" | "ts">): Promise<LogEvent> {
    const event = await storage.appendEvent({ ...input, actor: actorOf(input.actor) });
    const target = event.meta?.target;
    for (const l of listeners) {
      if (l.targets.has(event.artifact) || (typeof target === "string" && l.targets.has(target))) {
        try {
          l.fn(event);
        } catch {
          // A broken listener must not break the engine.
        }
      }
    }
    return event;
  }

  function interactionOf(run: Run): InteractionDefinition {
    const interaction = byName.get(run.interaction);
    if (!interaction) {
      throw new EngineError(
        409,
        `Run ${run.id} belongs to interaction "${run.interaction}", which is no longer registered. Add it back to the engine's interactions or cancel the run.`,
      );
    }
    return interaction;
  }

  async function requireRun(runId: string): Promise<Run> {
    const run = await storage.run(runId);
    if (!run) throw new EngineError(404, `Run ${runId} does not exist. Use the run id from the context package.`);
    return run;
  }

  /**
   * Moves a run to a new status if it is still in one of `from` (default: the
   * status it was read with), and logs it. Returns undefined if it had moved on.
   * A run that ends (done, failed, cancelled) takes its open questions with it.
   */
  async function setRunStatus(
    run: Run,
    patch: Partial<Pick<Run, "status" | "summary" | "harness">>,
    actor: Actor,
    from: RunStatus[] = [run.status],
  ): Promise<Run | undefined> {
    const updated = await storage.updateRun(run.id, patch, from);
    if (!updated) return undefined;
    await emit({
      artifact: `run:${run.id}`,
      change: "updated",
      actor,
      cause: { run: run.id },
      meta: { target: run.about, status: updated.status },
    });
    if (ENDED.has(updated.status)) await expireOpenApprovals(updated);
    // Input the agent never saw goes to the next run of the group, as it would without mid-run input.
    if (!ACTIVE.includes(updated.status) && updated.status !== "queued" && updated.pending?.length) {
      const left = await storage.takePending(updated.id, false);
      if (left.length) await queueRun(updated.interaction, updated.group, await eventsOf(left));
    }
    // A run that stopped being active frees its group: a queued run of that group may now be claimed.
    if (!ACTIVE.includes(updated.status)) wakeClaimers();
    return updated;
  }

  const runEnded = (run: Run): ToolOutcome => ({
    status: "error",
    code: "run_ended",
    message: `Run ${run.id} is ${run.status} and accepts no more tool calls. Stop working on it.`,
  });

  async function view(run: Run): Promise<RunView> {
    const progress = await storage.lastProgress(run.id);
    return progress ? { ...run, progress } : { ...run };
  }

  // --- record ---------------------------------------------------------------
  /** The group an event belongs to for an interaction (BRIEF-agent-interface.md §4); its artifact by default. */
  function groupOf(interaction: InteractionDefinition, event: LogEvent): ArtifactRef {
    if (!interaction.trigger.group) return event.artifact;
    try {
      const group = interaction.trigger.group(event);
      if (group === undefined) return event.artifact;
      if (!isArtifactRef(group)) throw new Error(`it returned ${JSON.stringify(group)}, not an artifact reference "type:id"`);
      return group;
    } catch (err) {
      log(`Interaction "${interaction.name}" trigger.group failed on event ${event.seq}: ${(err as Error).message}. Fix the trigger in agent/interactions.ts (a kit's trigger: the store you gave the kit); the event got its own run.`);
      return event.artifact;
    }
  }

  async function record(input: EventInput): Promise<LogEvent> {
    assertOpen();
    assertArtifact(input?.artifact, "artifact");
    if (!input.change || typeof input.change !== "string") throw new EngineError(400, `change is required, e.g. "created" or "updated".`);
    if (!input.actor?.kind || !input.actor.id) {
      throw new EngineError(400, `actor is required: { kind: "human" | "agent" | "system", id: "…" }.`);
    }
    const kinds = [input.actor.kind, ...(input.actor.onBehalfOf ? [input.actor.onBehalfOf.kind] : [])];
    if (!kinds.every((k) => ACTOR_KINDS.includes(k))) {
      throw new EngineError(400, `actor.kind must be "human", "agent" or "system", not ${JSON.stringify(input.actor.kind)}. A person's change is "human"; it triggers interactions.`);
    }
    if (input.meta !== undefined && (input.meta === null || typeof input.meta !== "object" || Array.isArray(input.meta))) {
      throw new EngineError(400, `meta must be an object of small scalars, e.g. { "target": "doc:contract" }.`);
    }
    if (input.ref != null && (typeof input.ref !== "string" || input.ref.length > MAX_META_STRING)) {
      throw new EngineError(400, `ref must be a reference string of at most ${MAX_META_STRING} characters, e.g. "comment:c_1". Put content in your app.`);
    }
    for (const [key, value] of Object.entries(input.meta ?? {})) {
      if (value === null || typeof value === "object") {
        throw new EngineError(400, `meta.${key} is not a scalar. meta holds small scalars only (string, number, boolean); put content in your app and reference it with ref.`);
      }
      if (typeof value === "string" && value.length > MAX_META_STRING) {
        throw new EngineError(400, `meta.${key} is ${value.length} characters; meta strings are at most ${MAX_META_STRING}. Put content in your app and reference it with ref.`);
      }
    }
    if (input.idempotencyKey) {
      const seen = (await storage.idempotent("event", input.idempotencyKey)) as number | undefined;
      const existing = seen === undefined ? undefined : await storage.event(seen);
      if (existing) {
        if (existing.artifact !== input.artifact || existing.change !== input.change) {
          throw new EngineError(409, `idempotencyKey "${input.idempotencyKey}" was already used for ${existing.artifact} ${existing.change}. Use a key unique to this change.`);
        }
        return existing;
      }
    }
    // Only the event's own fields go in the log (and to live listeners).
    const event = await emit({
      artifact: input.artifact,
      change: input.change,
      actor: actorOf(input.actor),
      ...(input.cause ? { cause: causeOf(input.cause) } : {}),
      ...(input.ref != null ? { ref: input.ref } : {}),
      ...(input.meta ? { meta: input.meta } : {}),
    });
    if (input.idempotencyKey) await storage.remember("event", input.idempotencyKey, event.seq);

    // Agents' own changes never trigger interactions, so an agent cannot loop on itself.
    if (event.actor.kind === "agent") return event;

    await dispatch(event);
    return event;
  }

  const unmatchedListeners = new Set<EventListener>();

  /** Queues (or joins) a run for each interaction the event triggers, skipping `skip`. Returns the new runs. */
  async function dispatch(event: LogEvent, skip = new Set<string>()): Promise<Run[]> {
    const type = `${artifactType(event.artifact)}.${event.change}`;
    const queued: Run[] = [];
    if (!interactions.some((i) => i.trigger.on === type)) {
      for (const listener of unmatchedListeners) {
        try {
          listener(event);
        } catch (err) {
          log(`An onUnmatched listener threw on event ${event.seq}: ${(err as Error).message}`);
        }
      }
    }
    try {
      for (const interaction of interactions) {
        if (interaction.trigger.on !== type || skip.has(interaction.name)) continue;
        try {
          if (interaction.trigger.when && !interaction.trigger.when(event)) continue;
        } catch (err) {
          log(`Interaction "${interaction.name}" trigger.when threw on event ${event.seq}: ${(err as Error).message}. Fix the trigger in agent/interactions.ts (a kit's trigger: the store you gave the kit); this event did not start it.`);
          continue;
        }
        const group = groupOf(interaction, event);
        // Same interaction and group, still queued: the event becomes one more input of that run.
        const joined = await storage.joinQueuedRun(interaction.name, group, event.seq, MAX_INPUTS);
        if (joined) {
          await emit({
            artifact: `run:${joined.id}`,
            change: "updated",
            actor: SYSTEM,
            cause: { event: event.seq },
            meta: { target: joined.about, status: "queued", inputs: joined.inputs.length },
          });
          continue;
        }
        // A running run of the group whose harness takes new input mid-run: the agent gets it when it calls finish.
        const active = await storage.joinActiveRun(interaction.name, group, event.seq, MAX_INPUTS);
        if (active) {
          await emit({
            artifact: `run:${active.id}`,
            change: "updated",
            actor: SYSTEM,
            cause: { event: event.seq },
            meta: { target: active.about, status: active.status, pending: active.pending?.length ?? 0 },
          });
          continue;
        }
        queued.push(await queueRun(interaction.name, group, [event]));
      }
    } finally {
      wakeClaimers();
    }
    return queued;
  }

  async function retrigger(seq: number): Promise<Run[]> {
    assertOpen();
    const event = await storage.event(seq);
    if (!event) throw new EngineError(404, `No event ${seq} in the log.`);
    if (event.actor.kind === "agent" || ["run", "proposal", "approval"].includes(artifactType(event.artifact))) {
      throw new EngineError(400, `Event ${seq} is ${event.actor.kind === "agent" ? "an agent's change" : "the engine's own"}; only people's changes trigger interactions.`);
    }
    const ran = new Set((await storage.runsAbout(event.artifact)).filter((r) => r.inputs.includes(seq)).map((r) => r.interaction));
    return dispatch(event, ran);
  }

  /** A new queued run for `events` (oldest first), on behalf of the first event's actor. */
  async function queueRun(interaction: string, group: ArtifactRef, events: LogEvent[]): Promise<Run> {
    const first = events[0]!;
    const { onBehalfOf: _ignored, ...human } = first.actor;
    const run: Run = {
      id: id("r"),
      interaction,
      status: "queued",
      about: first.artifact,
      trigger: first.seq,
      inputs: events.map((e) => e.seq),
      group,
      actor: { ...agent, onBehalfOf: human },
      createdAt: new Date().toISOString(),
    };
    await storage.insertRun(run);
    await emit({
      artifact: `run:${run.id}`,
      change: "created",
      actor: run.actor,
      cause: { event: first.seq },
      meta: { target: run.about, status: "queued", interaction, ...(events.length > 1 ? { inputs: events.length } : {}) },
    });
    return run;
  }

  async function eventsOf(seqs: number[]): Promise<LogEvent[]> {
    const events: LogEvent[] = [];
    for (const seq of seqs) {
      const event = await storage.event(seq);
      if (!event) throw new Error(`Its input event ${seq} is missing from the log.`);
      events.push(event);
    }
    return events;
  }

  /** Runs the interaction's resolvers for these inputs. */
  async function resolve(interaction: InteractionDefinition, inputs: LogEvent[], onBehalfOf: Principal) {
    const context: Record<string, unknown> = {};
    const sections: { resolver: (typeof interaction.context)[number]; value: unknown }[] = [];
    for (const resolver of interaction.context) {
      try {
        context[resolver.name] = await resolver.resolve({ trigger: inputs[0]!, inputs, onBehalfOf });
      } catch (err) {
        throw new Error(`Resolver "${resolver.name}" failed: ${(err as Error).message}. Fix the resolver in agent/ (for a kit's resolver, the store you gave the kit).`);
      }
      sections.push({ resolver, value: context[resolver.name] });
    }
    return { context, sections };
  }

  /**
   * Hands a mid-run run's pending inputs to the agent: a refused finish whose
   * text carries the new events and the context sections that changed since
   * the run's prompt. Undefined when nothing is pending.
   */
  async function deliverPending(run: Run): Promise<ToolOutcome | undefined> {
    const seqs = await storage.takePending(run.id, true);
    if (!seqs.length) return undefined;
    const interaction = interactionOf(run);
    const updated = (await storage.run(run.id)) ?? run;
    const inputs = await eventsOf(updated.inputs);
    const fresh = inputs.slice(-seqs.length);
    let sections: Awaited<ReturnType<typeof resolve>>["sections"] = [];
    try {
      sections = (await resolve(interaction, inputs, run.actor.onBehalfOf ?? run.actor)).sections;
    } catch (err) {
      log(`Run ${run.id}: could not refresh the context for its new input: ${(err as Error).message}`);
    }
    const prompt = (await storage.detail(run.id)).find((d) => d.kind === "prompt");
    const text = compileNewInput({ inputs: fresh, sections, ...(prompt?.kind === "prompt" ? { unchanged: (t: string) => prompt.system.includes(t) } : {}) });
    await emit({
      artifact: `run:${run.id}`,
      change: "updated",
      actor: SYSTEM,
      cause: { run: run.id },
      meta: { target: run.about, status: updated.status, inputs: updated.inputs.length },
    });
    return { status: "error", code: "new_input", message: `New input arrived (${fresh.length}); finish refused so the agent can handle it.`, text } as ToolOutcome & { text: string };
  }

  // --- claim ----------------------------------------------------------------
  /** Builds the package for a claimed run; on any failure the run is marked failed and null is returned. */
  async function buildPackage(run: Run, ask: string | undefined): Promise<ContextPackage | null> {
    try {
      const interaction = interactionOf(run);
      // A run put back in the queue may hold input that arrived while it was claimed.
      const pending = await storage.takePending(run.id, true);
      const inputs = await eventsOf([...run.inputs, ...pending]);
      const onBehalfOf = run.actor.onBehalfOf ?? run.actor;
      const { context, sections } = await resolve(interaction, inputs, onBehalfOf);
      let continuation: ContextPackage["continuation"];
      if (run.continues) {
        const previous = await storage.run(run.continues.run);
        const approval = await storage.approval(run.continues.approval);
        if (previous && approval) {
          continuation = {
            previousRun: { id: previous.id, ...(previous.summary ? { summary: previous.summary } : {}) },
            approval,
          };
        }
      }
      const tools = toolsFor(interaction, ask);
      const prompt = compilePrompt({ onBehalfOf, instructions: interaction.instructions, sections, inputs, ask, ...(continuation ? { continuation } : {}) });
      const pkg: ContextPackage = {
        run: { id: run.id, interaction: run.interaction, about: run.about },
        onBehalfOf,
        prompt,
        inputs,
        context,
        instructions: interaction.instructions,
        tools,
        ...(continuation ? { continuation } : {}),
      };
      await storage.addDetail(run.id, {
        kind: "prompt",
        ts: new Date().toISOString(),
        system: prompt.system,
        user: prompt.user,
        tools: tools.map((t) => t.name),
        ...(prompt.cuts ? { cuts: prompt.cuts } : {}),
      });
      return pkg;
    } catch (err) {
      const message = `${(err as Error).message} The run was marked failed.`;
      await storage.addDetail(run.id, { kind: "progress", ts: new Date().toISOString(), message: message.slice(0, 140) });
      await setRunStatus(run, { status: "failed", summary: message }, SYSTEM, ["running"]);
      return null;
    }
  }

  async function claim(body: ClaimBody, signal?: AbortSignal) {
    assertOpen();
    if (!body?.harness) throw new EngineError(400, `harness is required: a name for the worker, e.g. "pi".`);
    if (body.ask !== undefined && (typeof body.ask !== "string" || !/^[A-Za-z][\w.-]{0,63}$/.test(body.ask))) {
      throw new EngineError(400, `ask must be the name of the harness's own "ask the user" tool, e.g. "AskUserQuestion", or left out when it has none.`);
    }
    if (body.midRun !== undefined && typeof body.midRun !== "boolean") {
      throw new EngineError(400, `midRun must be true (the harness can give the agent a new message in the same run) or left out.`);
    }
    if (body.interactions !== undefined) {
      if (!Array.isArray(body.interactions) || body.interactions.some((n) => typeof n !== "string")) {
        throw new EngineError(400, `interactions must be an array of interaction names, e.g. ["${[...byName.keys()][0] ?? "comment.mention"}"].`);
      }
      const unknown = body.interactions.filter((n) => !byName.has(n));
      if (unknown.length) {
        throw new EngineError(400, `Unknown interaction ${unknown.map((n) => JSON.stringify(n)).join(", ")} in interactions. Registered: ${[...byName.keys()].join(", ")}.`);
      }
    }
    const deadline = Date.now() + claimWaitMs;
    while (!signal?.aborted && !closed && !retiring) {
      const seen = wakes;
      const run = await storage.claimRun(body.harness, body.interactions, { midRun: body.midRun === true });
      if (run) {
        await emit({
          artifact: `run:${run.id}`,
          change: "updated",
          actor: SYSTEM,
          cause: { run: run.id },
          meta: { target: run.about, status: "running", harness: body.harness },
        });
        const pkg = await buildPackage(run, body.ask);
        if (!pkg) continue;
        if (signal?.aborted || closed) {
          // The worker went away while the context was being resolved: put the run back.
          if (!closed) await setRunStatus(run, { status: "queued" }, SYSTEM, ["running"]);
          return null;
        }
        return pkg;
      }
      if (wakes !== seen) continue;
      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          waiters.delete(done);
          signal?.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, remaining);
        waiters.add(done);
        signal?.addEventListener("abort", done);
      });
    }
    return null;
  }

  // --- tool calls -----------------------------------------------------------
  /** Evaluates an action's policy. Fails closed: a policy that throws or returns no decision denies. */
  function decide(action: ActionDefinition, input: unknown, run: Run, approvedBy?: Principal): PolicyVerdict {
    const fix = `Fix the policy of ${action.name} in agent/actions.ts, or, for a kit's action, the rules and fallback you gave the kit.`;
    if (typeof action.policy !== "function") {
      if (DECISIONS.has(action.policy)) return { decision: action.policy };
      return { decision: "deny", reason: `The policy for ${action.name} is ${JSON.stringify(action.policy)}, not "auto", "propose", "deny" or a function, so the call was denied. ${fix}` };
    }
    let verdict: unknown;
    try {
      verdict = action.policy(input, {
        actor: run.actor,
        run: { id: run.id, interaction: run.interaction, about: run.about },
        ...(approvedBy ? { approvedBy } : {}),
      });
    } catch (err) {
      log(`Policy of ${action.name} threw: ${(err as Error).message}. ${fix}`);
      return { decision: "deny", reason: `The policy for ${action.name} failed (${(err as Error).message}), so the call was denied. ${fix}` };
    }
    if (typeof (verdict as { then?: unknown })?.then === "function") {
      // Denied below; keep its rejection from crashing the process.
      (verdict as Promise<unknown>).then(undefined, (err) => log(`Async policy of ${action.name} rejected: ${(err as Error)?.message}. ${fix}`));
    }
    const v = (typeof verdict === "string" ? { decision: verdict } : verdict) as PolicyVerdict | undefined;
    if (!v || typeof v !== "object" || !DECISIONS.has(v.decision)) {
      const got = typeof (verdict as { then?: unknown })?.then === "function" ? "a Promise (policy functions must be synchronous)" : JSON.stringify(verdict);
      log(`Policy of ${action.name} returned ${got}. ${fix}`);
      return { decision: "deny", reason: `The policy for ${action.name} returned ${got}, not "auto", "propose" or "deny", so the call was denied. ${fix}` };
    }
    if (action.readOnly && v.decision === "propose") {
      return { decision: "deny", reason: `${action.name} is read-only and cannot be proposed. ${fix}` };
    }
    return v;
  }

  async function runAction(run: Run, action: ActionDefinition, rawInput: unknown): Promise<ToolOutcome> {
    const parsed = action.input.safeParse(rawInput);
    if (!parsed.success) {
      return { status: "error", message: `Invalid input for ${action.name}: ${zodMessage(parsed.error)}. Call it again with input matching its schema.` };
    }
    const input = parsed.data;
    const runRef = { id: run.id, interaction: run.interaction, about: run.about };
    const { decision, reason } = decide(action, input, run);
    if (decision === "deny") {
      return {
        status: "denied",
        reason: `${reason ?? `Policy denies ${action.name} for this input.`} Do not retry the same change; tell the user what you could not do.`,
      };
    }
    let target: ArtifactRef;
    try {
      target = action.target(input);
      assertArtifact(target, `${action.name}.target(input)`);
      const within = action.within?.(input);
      if (within !== undefined) assertArtifact(within, `${action.name}.within(input)`);
    } catch (err) {
      return { status: "error", message: (err as Error).message };
    }

    if (action.check) {
      try {
        await action.check(input, { run: runRef, actor: run.actor });
      } catch (err) {
        return { status: "error", message: `${action.name} cannot be applied: ${(err as Error).message}` };
      }
    }

    if (decision === "propose") {
      const rationale = (input as { rationale?: unknown }).rationale;
      const proposal: Proposal = {
        id: id("p"),
        run: run.id,
        action: action.name,
        input,
        target,
        status: "pending",
        createdAt: new Date().toISOString(),
        ...(typeof rationale === "string" ? { rationale } : {}),
      };
      await storage.insertProposal(proposal);
      await emit({
        artifact: `proposal:${proposal.id}`,
        change: "created",
        actor: run.actor,
        cause: { run: run.id },
        meta: { target, action: action.name, status: "pending" },
      });
      return { status: "proposed", proposalId: proposal.id, ...(reason ? { reason } : {}) };
    }

    try {
      const output = await action.execute(input, { run: runRef, actor: run.actor });
      // Reads are not changes: they stay in the run's detail only.
      if (!action.readOnly) {
        await emit({
          artifact: target,
          change: "updated",
          actor: run.actor,
          cause: { run: run.id },
          ref: `run:${run.id}`,
          meta: changeMeta(action, input),
        });
      }
      return { status: "executed", output: output ?? null, ...(reason ? { reason } : {}) };
    } catch (err) {
      return { status: "error", message: (err as Error).message };
    }
  }

  // Concurrent retries with the same key share one execution.
  const inFlight = new Map<string, Promise<ToolResult>>();

  async function callTool(runId: string, tool: string, body: { input: unknown; idempotencyKey: string }): Promise<ToolResult> {
    assertOpen();
    if (typeof body?.idempotencyKey !== "string" || !body.idempotencyKey) {
      throw new EngineError(400, `idempotencyKey is required; use the model's tool call id so retries are safe.`);
    }
    const key = `${runId}\u0000${body.idempotencyKey}`;
    const running = inFlight.get(key);
    if (running) return running;
    const call = callToolOnce(runId, tool, body)
      .then((result) => withText(result, tool))
      .finally(() => inFlight.delete(key));
    inFlight.set(key, call);
    return call;
  }

  async function callToolOnce(runId: string, tool: string, body: { input: unknown; idempotencyKey: string }): Promise<ToolOutcome> {
    const run = await requireRun(runId);
    const scope = `run:${runId}`;
    let target: ArtifactRef | undefined;
    let readOnly: true | undefined;
    let label: string | undefined;
    const input = fingerprint(body.input);
    const seen = (await storage.idempotent(scope, body.idempotencyKey)) as { tool?: string; input?: string; result?: ToolOutcome } | ToolOutcome | undefined;
    if (seen) {
      const stored = "result" in seen && seen.result ? seen : { tool: undefined, input: undefined, result: seen as ToolOutcome };
      // A retry repeats the same call; a different call under a used key is a harness bug, not a retry.
      if ((stored.tool && stored.tool !== tool) || (stored.input && stored.input !== input)) {
        return {
          status: "error",
          message: `idempotencyKey "${body.idempotencyKey}" was already used in this run for a different call (${stored.tool ?? "another tool"}). Use the model's tool call id, which is unique per call.`,
        };
      }
      return stored.result!;
    }
    if (run.status === "queued") {
      return { status: "error", message: `Run ${runId} is queued, not claimed. Claim work with POST /runs/claim and use the run id from the package it returns.` };
    }
    if (!ACTIVE.includes(run.status)) return runEnded(run);
    await storage.touchRun(runId);
    const interaction = interactionOf(run);
    const ts = () => new Date().toISOString();
    const remember = (result: ToolOutcome) => storage.remember(scope, body.idempotencyKey, { tool, input, result: withText(result, tool) });
    let result: ToolOutcome;

    if (tool === "report_progress") {
      const parsed = reportProgressInput.safeParse(body.input);
      if (!parsed.success) {
        result = { status: "error", message: `Invalid input for report_progress: ${zodMessage(parsed.error)}. Send { message } of 1 to 140 characters.` };
      } else {
        await storage.addDetail(runId, { kind: "progress", ts: ts(), message: parsed.data.message });
        await emit({
          artifact: `run:${runId}`,
          change: "updated",
          actor: run.actor,
          cause: { run: runId },
          ref: `run:${runId}`,
          meta: { target: run.about, status: run.status, progress: true },
        });
        result = { status: "executed", output: { ok: true } };
      }
      // Progress is already in the detail as a progress line; no tool_call entry.
      await remember(result);
      return result;
    }

    if (tool === "finish") {
      const parsed = finishInput.safeParse(body.input);
      if (!parsed.success) {
        result = { status: "error", message: `Invalid input for finish: ${zodMessage(parsed.error)}. Send { outcome: "done" | "needs_input" | "failed", summary }.` };
      } else {
        const delivered = parsed.data.outcome === "done" && run.midRun ? await deliverPending(run) : undefined;
        if (delivered) {
          await storage.addDetail(runId, { kind: "tool_call", ts: ts(), tool, input: body.input, result: withText(delivered, tool) });
          await remember(delivered);
          return delivered;
        }
        const finished = await setRunStatus(run, { status: parsed.data.outcome, summary: parsed.data.summary }, run.actor, ACTIVE);
        if (!finished) return runEnded((await storage.run(runId)) ?? run);
        result = { status: "executed", output: { status: parsed.data.outcome } };
        // An answer that arrived before the run ended was never seen by the agent: continue now.
        if (parsed.data.outcome === "needs_input") {
          const answered = (await storage.approvalsOfRun(run.id)).filter((a) => a.status === "answered" && !a.consumedBy).reverse();
          for (const a of answered) if (await startContinuation(finished, a)) break;
        }
      }
    } else if (tool === "request_approval") {
      const parsed = requestApprovalInput.safeParse(body.input);
      if (!parsed.success) {
        result = { status: "error", message: `Invalid input for request_approval: ${zodMessage(parsed.error)}. Send { question, options?: [at least 2], target?: "type:id" }.` };
      } else {
        try {
          const approval = await createApproval(run, parsed.data, "tool");
          result = { status: "executed", output: { approvalId: approval.id } };
        } catch (err) {
          if ((err as Error).name !== "EngineError") throw err;
          result = { status: "error", message: (err as Error).message };
        }
      }
    } else {
      const action = interaction.actions.find((a) => a.name === tool);
      if (!action || action.policy === "deny") {
        const allowed = toolsFor(interaction).map((t) => t.name).join(", ");
        result = { status: "denied", reason: `Tool "${tool}" is not available in "${interaction.name}". Use one of: ${allowed}.` };
      } else {
        result = await runAction(run, action, body.input);
        if (action.readOnly) readOnly = true;
        // How the call reads to people, for any call with valid input (a refused change is listed too).
        const parsed = action.input.safeParse(body.input);
        if (parsed.success && action.label) {
          try {
            label = action.label(parsed.data);
          } catch {
            // A label is only for display; the call stands without one.
          }
        }
        if (parsed.success && (result.status === "executed" || result.status === "proposed")) {
          // Which artifact it acted on, so a page can list the calls for its own target.
          try {
            target = action.target(parsed.data);
          } catch {
            // runAction already validated both; nothing to add.
          }
        }
      }
    }
    await storage.addDetail(runId, { kind: "tool_call", ts: ts(), tool, input: body.input, result: withText(result, tool), ...(target ? { target } : {}), ...(readOnly ? { readOnly } : {}), ...(label ? { label } : {}) });
    await remember(result);
    return result;
  }

  // --- proposals ------------------------------------------------------------
  async function requirePending(proposalId: string): Promise<Proposal> {
    const proposal = await storage.proposal(proposalId);
    if (!proposal) throw new EngineError(404, `Proposal ${proposalId} does not exist. Use an id from GET /proposals?target=….`);
    if (proposal.status === "approved") {
      throw new EngineError(409, `Proposal ${proposalId} is being applied right now. Reload proposals in a moment.`);
    }
    if (proposal.status !== "pending") {
      throw new EngineError(409, `Proposal ${proposalId} is ${proposal.status}; only pending proposals can be approved or rejected. Reload proposals.`);
    }
    return proposal;
  }

  async function setProposal(p: Proposal, status: ProposalStatus, actor: Actor, from: ProposalStatus[], staleReason?: string): Promise<Proposal> {
    const updated = await storage.setProposalStatus(p.id, status, from, staleReason);
    if (!updated) throw new EngineError(409, `Proposal ${p.id} was approved or rejected by someone else just now. Reload proposals.`);
    await emit({
      artifact: `proposal:${p.id}`,
      change: "updated",
      actor,
      cause: { run: p.run },
      meta: { target: p.target, action: p.action, status },
    });
    return updated;
  }

  async function approve(proposalId: string, by: Principal): Promise<Proposal> {
    assertOpen();
    assertPrincipal(by, "approving");
    const proposal = await requirePending(proposalId);
    const run = await requireRun(proposal.run);
    const action = byName.get(run.interaction)?.actions.find((a) => a.name === proposal.action);

    // Claim it first, so a second approve or a reject can't interleave with the user's code.
    if (!(await storage.setProposalStatus(proposal.id, "approved", ["pending"]))) {
      throw new EngineError(409, `Proposal ${proposalId} was approved or rejected by someone else just now. Reload proposals.`);
    }
    const settle = (status: ProposalStatus, staleReason?: string) => setProposal(proposal, status, by, ["approved"], staleReason);
    const release = () => storage.setProposalStatus(proposal.id, "pending", ["approved"]);

    if (!action) {
      return settle("stale", byName.has(run.interaction)
        ? `The app no longer has the action ${proposal.action} in "${run.interaction}".`
        : `The app no longer has the interaction "${run.interaction}".`);
    }
    // Re-validate and re-check policy: the app or the registry may have changed since.
    const parsed = action.input.safeParse(proposal.input);
    if (!parsed.success) return settle("stale", `The proposal no longer matches ${action.name}'s input: ${zodMessage(parsed.error)}.`);
    const { decision, reason } = decide(action, parsed.data, run, by);
    if (decision === "deny") {
      await release();
      throw new EngineError(403, `${reason ?? `Policy now denies ${action.name} for this input.`} The proposal cannot be applied; reject it, or change the rule and approve again.`);
    }
    const ctx = { run: { id: run.id, interaction: run.interaction, about: run.about }, actor: run.actor, approvedBy: by };
    if (action.check) {
      try {
        await action.check(parsed.data, ctx);
      } catch (err) {
        return settle("stale", (err as Error)?.message);
      }
    }
    try {
      await action.execute(parsed.data, ctx);
    } catch (err) {
      if (err instanceof StaleError || (err as Error)?.name === "StaleError") return settle("stale", (err as Error).message);
      await release();
      throw new EngineError(500, `Applying proposal ${proposalId} failed: ${(err as Error).message}. It is still pending; fix ${action.name}'s execute and approve again.`);
    }
    const applied = await settle("applied");
    await emit({
      artifact: proposal.target,
      change: "updated",
      actor: principalOf(by),
      cause: { run: run.id },
      ref: `proposal:${proposal.id}`,
      meta: changeMeta(action, parsed.data),
    });
    return applied;
  }

  async function reject(proposalId: string, by: Principal): Promise<Proposal> {
    assertOpen();
    assertPrincipal(by, "rejecting");
    const proposal = await requirePending(proposalId);
    return setProposal(proposal, "rejected", by, ["pending"]);
  }

  // --- runs -----------------------------------------------------------------
  async function heartbeat(runId: string): Promise<{ status: RunStatus; active: boolean }> {
    assertOpen();
    const run = await requireRun(runId);
    const active = ACTIVE.includes(run.status);
    if (active) await storage.touchRun(runId);
    return { status: run.status, active };
  }

  async function cancel(runId: string, by: Principal): Promise<Run> {
    assertOpen();
    assertPrincipal(by, "cancelling");
    const run = await requireRun(runId);
    if (ENDED.has(run.status)) return run;
    const cancelled = await setRunStatus(run, { status: "cancelled" }, principalOf(by), ["queued", "running", "awaiting_approval", "needs_input"]);
    return cancelled ?? (await requireRun(runId));
  }

  async function replay(runId: string): Promise<Run> {
    assertOpen();
    const original = await requireRun(runId);
    interactionOf(original);
    const run: Run = { ...original, id: id("r"), status: "queued", createdAt: new Date().toISOString() };
    delete run.harness;
    delete run.summary;
    await storage.insertRun(run);
    await emit({
      artifact: `run:${run.id}`,
      change: "created",
      actor: { kind: "system", id: "replay" },
      cause: { event: run.trigger, run: original.id },
      meta: { target: run.about, status: "queued", interaction: run.interaction },
    });
    wakeClaimers();
    return run;
  }

  // --- approval requests ----------------------------------------------------
  const approvalWaiters = new Map<string, Set<() => void>>();
  const wakeApproval = (approvalId: string) => approvalWaiters.get(approvalId)?.forEach((w) => w());

  async function createApproval(
    run: Run,
    input: { question: string; options?: string[] | undefined; target?: string | undefined; expiresAt?: string | undefined },
    source: ApprovalRequest["source"],
  ): Promise<ApprovalRequest> {
    if (!ACTIVE.includes(run.status)) {
      throw new EngineError(409, `Run ${run.id} is ${run.status}; only a running run can ask for approval. Ask from the run that is doing the work.`);
    }
    const open = (await storage.approvalsOfRun(run.id)).find((a) => a.status === "pending");
    if (open) {
      throw new EngineError(409, `Run ${run.id} already has an open question (${open.id}). Ask one question at a time; put the choices in options.`);
    }
    const approval: ApprovalRequest = {
      id: id("a"),
      run: run.id,
      question: input.question,
      target: (input.target as ArtifactRef | undefined) ?? run.about,
      source,
      status: "pending",
      createdAt: new Date().toISOString(),
      ...(input.options ? { options: input.options } : {}),
      ...(input.expiresAt ? { expiresAt: new Date(input.expiresAt).toISOString() } : {}),
    };
    await storage.insertApproval(approval);
    await emit({
      artifact: `approval:${approval.id}`,
      change: "created",
      actor: run.actor,
      cause: { run: run.id },
      meta: { target: approval.target, status: "pending", source },
    });
    if (run.status === "running") await setRunStatus(run, { status: "awaiting_approval" }, run.actor, ["running"]);
    return approval;
  }

  async function settleExpired(approval: ApprovalRequest): Promise<void> {
    if (!(await storage.settleApproval(approval.id, "expired"))) return;
    await emit({
      artifact: `approval:${approval.id}`,
      change: "expired",
      actor: SYSTEM,
      cause: { run: approval.run },
      meta: { target: approval.target, status: "expired" },
    });
    wakeApproval(approval.id);
  }

  async function expireOpenApprovals(run: Run): Promise<void> {
    for (const a of await storage.approvalsOfRun(run.id)) if (a.status === "pending") await settleExpired(a);
  }

  async function startContinuation(previous: Run, approval: ApprovalRequest): Promise<Run | undefined> {
    if (!byName.has(previous.interaction)) {
      log(`Approval ${approval.id} was answered, but interaction "${previous.interaction}" is no longer registered, so no continuation run started. Add it back to the engine's interactions.`);
      return undefined;
    }
    const runId = id("r");
    if (!(await storage.consumeApproval(approval.id, runId))) return undefined;
    const run: Run = {
      id: runId,
      interaction: previous.interaction,
      status: "queued",
      about: previous.about,
      trigger: previous.trigger,
      inputs: previous.inputs,
      group: previous.group,
      actor: previous.actor,
      createdAt: new Date().toISOString(),
      continues: { run: previous.id, approval: approval.id },
    };
    await storage.insertRun(run);
    await emit({
      artifact: `run:${run.id}`,
      change: "created",
      actor: run.actor,
      cause: { run: previous.id },
      meta: { target: run.about, status: "queued", interaction: run.interaction, approval: approval.id },
    });
    wakeClaimers();
    return run;
  }

  async function expireDue(): Promise<void> {
    for (const due of await storage.dueApprovals(new Date().toISOString())) await settleExpired(due);
  }

  /** The run lease: ends claimed runs whose harness went quiet. */
  async function expireStaleRuns(): Promise<void> {
    const before = new Date(Date.now() - runTimeoutMs).toISOString();
    const minutes = Math.round(runTimeoutMs / 60_000) || 1;
    for (const run of await storage.inactiveRuns(ACTIVE, before)) {
      if (run.status === "running") {
        // An answer the agent never received: continue the work from it instead of failing. An answer the
        // harness already received (consumed by this run) cannot start a continuation: the run fails below.
        const answered = (await storage.approvalsOfRun(run.id)).filter((a) => a.status === "answered" && !a.consumedBy).reverse();
        if (answered.length) {
          const waiting = await setRunStatus(run, { status: "needs_input", summary: "The harness stopped before it received the answer; continuing in a new run." }, SYSTEM, ["running"]);
          let continued = false;
          if (waiting) for (const a of answered) if ((continued = !!(await startContinuation(waiting, a)))) break;
          // Lost a race with another consumer: don't leave the run waiting for an answer nobody can give.
          if (waiting && !continued) {
            await setRunStatus(waiting, { status: "failed", summary: `The harness stopped responding (no tool call for ${minutes} min) after the answer was delivered. Trigger the interaction again.` }, SYSTEM, ["needs_input"]);
          }
          continue;
        }
        await setRunStatus(run, { status: "failed", summary: `The harness stopped responding (no tool call for ${minutes} min). Trigger the interaction again, or replay the run.` }, SYSTEM, ["running"]);
      } else {
        await setRunStatus(run, { status: "needs_input", summary: "The harness stopped waiting for an answer. Answering the open question starts a new run." }, SYSTEM, ["awaiting_approval"]);
      }
    }
  }

  /** Proposals left `approved` (the server stopped or execute hung while applying) go back to pending. */
  async function releaseStuckProposals(): Promise<void> {
    const before = new Date(Date.now() - runTimeoutMs).toISOString();
    for (const p of await storage.approvedBefore(before)) {
      if (!(await storage.setProposalStatus(p.id, "pending", ["approved"]))) continue;
      log(`Proposal ${p.id} was still being applied after ${Math.round(runTimeoutMs / 60_000) || 1} min (the server stopped or ${p.action}'s execute hung). It is pending again; check whether its change was applied before approving it again.`);
      await emit({ artifact: `proposal:${p.id}`, change: "updated", actor: SYSTEM, cause: { run: p.run }, meta: { target: p.target, action: p.action, status: "pending" } });
    }
  }

  const sweeper = setInterval(() => {
    if (closed || retiring) return;
    void expireDue().then(expireStaleRuns).then(releaseStuckProposals).catch((err) => log(`Sweep failed: ${(err as Error).message}`));
  }, 1000);
  sweeper.unref?.();

  async function requireApproval(approvalId: string): Promise<ApprovalRequest> {
    const approval = await storage.approval(approvalId);
    if (!approval) throw new EngineError(404, `Approval ${approvalId} does not exist. Use an id from GET /approvals?target=… or from request_approval's output.`);
    return approval;
  }

  async function requestApproval(runId: string, body: { question: string; options?: string[]; target?: ArtifactRef; expiresAt?: string }) {
    assertOpen();
    const parsed = harnessApprovalInput.safeParse(body);
    if (!parsed.success) {
      throw new EngineError(400, `Invalid approval request: ${zodMessage(parsed.error)}. Send { question, options?: [at least 2], target?: "type:id", expiresAt?: ISO time }.`);
    }
    const run = await requireRun(runId);
    await storage.touchRun(runId);
    return createApproval(run, parsed.data, "harness");
  }

  async function approval(approvalId: string, waitMs = 0, signal?: AbortSignal): Promise<ApprovalRequest> {
    assertOpen();
    await expireDue();
    let current = await requireApproval(approvalId);
    if (waitMs > 0) await storage.touchRun(current.run);
    if (current.status === "pending" && waitMs > 0) {
      await new Promise<void>((resolve) => {
        let set = approvalWaiters.get(approvalId);
        if (!set) approvalWaiters.set(approvalId, (set = new Set()));
        const done = () => {
          clearTimeout(timer);
          set!.delete(done);
          if (!set!.size) approvalWaiters.delete(approvalId);
          signal?.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, Math.min(waitMs, MAX_WAIT_MS));
        set.add(done);
        signal?.addEventListener("abort", done);
      });
      // Closed meanwhile (dev reload): return what we had; the harness polls again.
      if (closed || retiring) return current;
      current = await requireApproval(approvalId);
    }
    // Delivered to the harness that is waiting: the asking run consumes it.
    if (waitMs > 0 && current.status === "answered" && !signal?.aborted && (await storage.consumeApproval(current.id, current.run))) {
      current = { ...current, consumedBy: current.run };
    }
    return current;
  }

  async function answer(approvalId: string, body: ApprovalAnswer): Promise<ApprovalRequest> {
    assertOpen();
    assertPrincipal(body?.by, "answering");
    const parsedBody = answerBody.safeParse(body);
    if (!parsedBody.success) {
      throw new EngineError(400, `Invalid answer: ${zodMessage(parsedBody.error)}. Send { by, choice?: string, text?: string of at most ${MAX_ANSWER_CHARS} characters }.`);
    }
    await expireDue();
    const request = await requireApproval(approvalId);
    if (request.status !== "pending") {
      throw new EngineError(409, `Approval ${approvalId} is ${request.status} and cannot be answered. Reload approvals; ask the agent again if it expired.`);
    }
    if (request.options) {
      if (!body.choice || !request.options.includes(body.choice)) {
        throw new EngineError(400, `Answer with choice set to one of: ${request.options.map((o) => JSON.stringify(o)).join(", ")}.`);
      }
    } else if (!body.text?.trim()) {
      throw new EngineError(400, `This request has no options; answer with { text: "…" }.`);
    }
    const answerValue: ApprovalAnswer = {
      by: principalOf(body.by),
      ...(body.choice ? { choice: body.choice } : {}),
      ...(body.text ? { text: body.text } : {}),
    };
    const answered = await storage.settleApproval(approvalId, "answered", answerValue);
    if (!answered) throw new EngineError(409, `Approval ${approvalId} was settled by someone else just now. Reload approvals.`);
    await emit({
      artifact: `approval:${approvalId}`,
      change: "answered",
      actor: principalOf(body.by),
      cause: { run: request.run },
      meta: { target: request.target, status: "answered" },
    });
    wakeApproval(approvalId);

    const run = await storage.run(request.run);
    if (run?.status === "needs_input") {
      await startContinuation(run, answered);
    } else if (run?.status === "awaiting_approval") {
      const stillPending = (await storage.approvalsOfRun(run.id)).some((a) => a.status === "pending");
      if (!stillPending) await setRunStatus(run, { status: "running" }, principalOf(body.by), ["awaiting_approval"]);
    }
    return answered;
  }

  /** Ends everything that waits: the sweeper, long polls and live streams. */
  function stopWaiting() {
    clearInterval(sweeper);
    wakeClaimers();
    for (const set of approvalWaiters.values()) for (const w of [...set]) w();
    for (const l of [...listeners]) {
      listeners.delete(l);
      try {
        l.onClose?.();
      } catch {
        // ignore
      }
    }
  }

  let retired: Promise<void> | undefined;
  function retire(): Promise<void> {
    return (retired ??= (async () => {
      if (closed) return;
      retiring = true;
      stopWaiting();
      if (active) {
        // A call that hangs (an execute that never returns) does not keep the old engine open for ever.
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([new Promise<void>((resolve) => (idle = resolve)), new Promise<void>((resolve) => (timer = setTimeout(resolve, runTimeoutMs)).unref?.())]);
        clearTimeout(timer);
      }
      close();
    })());
  }

  function close() {
    if (closed) return;
    closed = true;
    stopWaiting();
    const users = (storageUsers.get(storage) ?? 1) - 1;
    if (users > 0) storageUsers.set(storage, users);
    else {
      storageUsers.delete(storage);
      storage.close?.();
    }
  }

  return {
    storage,
    interactions,
    replay: tracked(replay),
    requestApproval: tracked(requestApproval),
    approval: tracked(approval),
    approvals: async (target) => {
      assertOpen();
      assertArtifact(target, "target");
      await expireDue();
      return storage.approvalsFor(target);
    },
    answer: tracked(answer),
    record: tracked(record),
    claim: tracked(claim),
    callTool: tracked(callTool),
    heartbeat: tracked(heartbeat),
    proposals: async (target) => {
      assertOpen();
      assertArtifact(target, "target");
      return storage.proposalsFor(target);
    },
    approve: tracked(approve),
    reject: tracked(reject),
    runs: async (target) => {
      assertOpen();
      assertArtifact(target, "target");
      return Promise.all((await storage.runsAbout(target)).map(view));
    },
    run: async (runId) => {
      assertOpen();
      const run = await requireRun(runId);
      return { run: await view(run), detail: await storage.detail(runId) };
    },
    cancel: tracked(cancel),
    subscribe(targets, fn, onClose) {
      assertOpen();
      targets.forEach((t) => assertArtifact(t, "target"));
      const entry = { targets: new Set<string>(targets), fn, onClose };
      listeners.add(entry);
      return () => listeners.delete(entry);
    },
    onUnmatched(listener) {
      unmatchedListeners.add(listener);
      return () => unmatchedListeners.delete(listener);
    },
    retrigger: tracked(retrigger),
    close,
    retire,
  };
}
