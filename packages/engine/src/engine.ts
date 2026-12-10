/**
 * The engine: turns events into runs, serves context packages, applies policy
 * to every tool call, and keeps the event log. Transport-free; `http.ts`
 * exposes it over the HTTP contract.
 */
import { randomUUID } from "node:crypto";
import {
  StaleError,
  requestApprovalInput,
  toolsFor,
  validateRegistry,
  type ActionDefinition,
  type Actor,
  type ApprovalAnswer,
  type ApprovalRequest,
  type ArtifactRef,
  type ContextPackage,
  type EventInput,
  type InteractionDefinition,
  type LogEvent,
  type PolicyVerdict,
  type Principal,
  type Proposal,
  type Run,
  type RunDetailEntry,
  type RunView,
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
}

export type EventListener = (event: LogEvent) => void;

export interface Engine {
  readonly storage: Storage;
  readonly interactions: readonly InteractionDefinition[];
  /** Appends a change to the log, then queues a run for every interaction it triggers. */
  record(input: EventInput): Promise<LogEvent>;
  claim(body: { harness: string; interactions?: string[] }, signal?: AbortSignal): Promise<ContextPackage | null>;
  callTool(runId: string, tool: string, body: { input: unknown; idempotencyKey: string }): Promise<ToolResult>;
  proposals(target: ArtifactRef): Promise<Proposal[]>;
  approve(proposalId: string, by: Principal): Promise<Proposal>;
  reject(proposalId: string, by: Principal, reason?: string): Promise<Proposal>;
  runs(target: ArtifactRef): Promise<RunView[]>;
  run(runId: string): Promise<{ run: RunView; detail: RunDetailEntry[] }>;
  cancel(runId: string, by: Principal): Promise<Run>;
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
  /** Live events for the given artifacts (matching `artifact` or `meta.target`). Returns unsubscribe. */
  subscribe(targets: ArtifactRef[], listener: EventListener): () => void;
}

const ARTIFACT_RE = /^[a-z][a-z0-9_-]*(:[^:\s]+)+$/i;
const TERMINAL = new Set(["done", "failed", "cancelled", "needs_input"]);
const ACTIVE = new Set(["running", "awaiting_approval"]);
const MAX_WAIT_MS = 60_000;

const progressInput = z.object({ message: z.string().min(1).max(140) });
const finishInput = z.object({ outcome: z.enum(["done", "needs_input", "failed"]), summary: z.string() });
const harnessApprovalInput = requestApprovalInput.extend({ expiresAt: z.iso.datetime().optional() });

/** `comment:c_1` -> `comment`; `slack:thread:C1.2` -> `slack:thread`. */
export function artifactType(ref: string): string {
  return ref.slice(0, ref.lastIndexOf(":"));
}

function assertArtifact(ref: unknown, field: string): asserts ref is ArtifactRef {
  if (typeof ref !== "string" || !ARTIFACT_RE.test(ref)) {
    throw new EngineError(
      400,
      `${field} must be an artifact reference "type:id" such as "comment:c_1", got ${JSON.stringify(ref)}.`,
    );
  }
}

function zodMessage(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`).join("; ");
}

const id = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

export function createEngine(options: EngineOptions): Engine {
  const { storage, interactions } = options;
  const issues = validateRegistry(interactions).filter((i) => i.severity === "error");
  if (issues.length) {
    throw new Error(`agentos registry is invalid:\n- ${issues.map((i) => i.message).join("\n- ")}`);
  }
  const agent: Principal = options.agent ?? { kind: "agent", id: "agent", name: "Agent" };
  const claimWaitMs = options.claimWaitMs ?? 20_000;
  const byName = new Map(interactions.map((i) => [i.name, i]));

  // --- live fan-out ---------------------------------------------------------
  const listeners = new Set<{ targets: Set<string>; fn: EventListener }>();
  const waiters = new Set<() => void>();
  const wakeClaimers = () => {
    for (const w of [...waiters]) w();
  };

  async function emit(input: Omit<LogEvent, "seq" | "ts">): Promise<LogEvent> {
    const event = await storage.appendEvent(input);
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

  async function setRunStatus(run: Run, patch: Partial<Pick<Run, "status" | "summary" | "harness">>, actor: Actor) {
    const updated = await storage.updateRun(run.id, patch);
    await emit({
      artifact: `run:${run.id}`,
      change: "updated",
      actor,
      cause: { run: run.id },
      meta: { target: run.about, status: updated.status },
    });
    return updated;
  }

  async function view(run: Run): Promise<RunView> {
    const detail = await storage.detail(run.id);
    const last = [...detail].reverse().find((d) => d.kind === "progress");
    return last?.kind === "progress" ? { ...run, progress: last.message } : { ...run };
  }

  // --- record ---------------------------------------------------------------
  async function record(input: EventInput): Promise<LogEvent> {
    assertArtifact(input.artifact, "artifact");
    if (!input.change) throw new EngineError(400, `change is required, e.g. "created" or "updated".`);
    if (!input.actor?.kind || !input.actor.id) {
      throw new EngineError(400, `actor is required: { kind: "human" | "agent" | "system", id: "…" }.`);
    }
    if (input.meta && Object.values(input.meta).some((v) => typeof v === "object")) {
      throw new EngineError(400, `meta holds small scalars only (string, number, boolean). Put content in your app and reference it with ref.`);
    }
    if (input.idempotencyKey) {
      const seen = (await storage.idempotent("event", input.idempotencyKey)) as number | undefined;
      if (seen !== undefined) {
        const existing = await storage.event(seen);
        if (existing) return existing;
      }
    }
    const { idempotencyKey, ...rest } = input;
    const event = await emit(rest);
    if (idempotencyKey) await storage.remember("event", idempotencyKey, event.seq);

    // Agents' own changes never trigger interactions, so an agent cannot loop on itself.
    if (event.actor.kind === "agent") return event;

    const type = `${artifactType(event.artifact)}.${event.change}`;
    for (const interaction of interactions) {
      if (interaction.trigger.on !== type) continue;
      if (interaction.trigger.when && !interaction.trigger.when(event)) continue;
      const { onBehalfOf: _ignored, ...human } = event.actor;
      const run: Run = {
        id: id("r"),
        interaction: interaction.name,
        status: "queued",
        about: event.artifact,
        trigger: event.seq,
        actor: { ...agent, onBehalfOf: human },
        createdAt: new Date().toISOString(),
      };
      await storage.insertRun(run);
      await emit({
        artifact: `run:${run.id}`,
        change: "created",
        actor: run.actor,
        cause: { event: event.seq },
        meta: { target: run.about, status: "queued", interaction: interaction.name },
      });
    }
    wakeClaimers();
    return event;
  }

  // --- claim ----------------------------------------------------------------
  async function buildPackage(run: Run): Promise<ContextPackage | null> {
    const interaction = interactionOf(run);
    const trigger = await storage.event(run.trigger);
    const onBehalfOf = run.actor.onBehalfOf ?? run.actor;
    const context: Record<string, unknown> = {};
    for (const resolver of interaction.context) {
      try {
        context[resolver.name] = await resolver.resolve({ trigger: trigger!, onBehalfOf });
      } catch (err) {
        const message = `Resolver "${resolver.name}" failed: ${(err as Error).message}. Fix it in agent/resolvers.ts; the run was marked failed.`;
        await storage.addDetail(run.id, { kind: "progress", ts: new Date().toISOString(), message: message.slice(0, 140) });
        await setRunStatus(run, { status: "failed", summary: message }, { kind: "system", id: "engine" });
        return null;
      }
    }
    const pkg: ContextPackage = {
      run: { id: run.id, interaction: run.interaction },
      onBehalfOf,
      context,
      instructions: interaction.instructions,
      tools: toolsFor(interaction),
    };
    if (run.continues) {
      const previous = await storage.run(run.continues.run);
      const approval = await storage.approval(run.continues.approval);
      if (previous && approval) {
        pkg.continuation = {
          previousRun: { id: previous.id, ...(previous.summary ? { summary: previous.summary } : {}) },
          approval,
        };
      }
    }
    return pkg;
  }

  async function claim(body: { harness: string; interactions?: string[] }, signal?: AbortSignal) {
    if (!body?.harness) throw new EngineError(400, `harness is required: a name for the worker, e.g. "pi-worker".`);
    const deadline = Date.now() + claimWaitMs;
    while (!signal?.aborted) {
      const run = await storage.claimRun(body.harness, body.interactions);
      if (run) {
        await emit({
          artifact: `run:${run.id}`,
          change: "updated",
          actor: { kind: "system", id: "engine" },
          cause: { run: run.id },
          meta: { target: run.about, status: "running", harness: body.harness },
        });
        const pkg = await buildPackage(run);
        if (pkg) return pkg;
        continue;
      }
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
  function decide(action: ActionDefinition, input: unknown, run: Run): PolicyVerdict {
    if (typeof action.policy !== "function") return { decision: action.policy };
    const verdict = action.policy(input, { actor: run.actor, run: { id: run.id, interaction: run.interaction } });
    return typeof verdict === "string" ? { decision: verdict } : verdict;
  }

  async function runAction(run: Run, action: ActionDefinition, rawInput: unknown): Promise<ToolResult> {
    const parsed = action.input.safeParse(rawInput);
    if (!parsed.success) {
      return { status: "error", message: `Invalid input for ${action.name}: ${zodMessage(parsed.error)}. Call it again with input matching its schema.` };
    }
    const input = parsed.data;
    const runRef = { id: run.id, interaction: run.interaction };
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
    } catch (err) {
      return { status: "error", message: (err as Error).message };
    }

    if (action.check) {
      try {
        await action.check(input);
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
      return { status: "proposed", proposalId: proposal.id };
    }

    try {
      const output = await action.execute(input, { run: runRef, actor: run.actor });
      await emit({
        artifact: target,
        change: "updated",
        actor: run.actor,
        cause: { run: run.id },
        ref: `run:${run.id}`,
        meta: { tool: action.name },
      });
      return { status: "executed", output: output ?? null };
    } catch (err) {
      return { status: "error", message: (err as Error).message };
    }
  }

  async function callTool(runId: string, tool: string, body: { input: unknown; idempotencyKey: string }): Promise<ToolResult> {
    if (!body?.idempotencyKey) {
      throw new EngineError(400, `idempotencyKey is required; use the model's tool call id so retries are safe.`);
    }
    const run = await requireRun(runId);
    const scope = `run:${runId}`;
    const seen = (await storage.idempotent(scope, body.idempotencyKey)) as ToolResult | undefined;
    if (seen) return seen;
    if (!ACTIVE.has(run.status)) {
      return { status: "error", message: `Run ${runId} is ${run.status} and accepts no more tool calls. Stop working on it.` };
    }
    const interaction = interactionOf(run);
    const ts = () => new Date().toISOString();
    let result: ToolResult;

    if (tool === "report_progress") {
      const parsed = progressInput.safeParse(body.input);
      if (!parsed.success) {
        result = { status: "error", message: `Invalid input for report_progress: ${zodMessage(parsed.error)}. Send { message } of at most 140 characters.` };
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
      await storage.remember(scope, body.idempotencyKey, result);
      return result;
    }

    if (tool === "finish") {
      const parsed = finishInput.safeParse(body.input);
      if (!parsed.success) {
        result = { status: "error", message: `Invalid input for finish: ${zodMessage(parsed.error)}. Send { outcome: "done" | "needs_input" | "failed", summary }.` };
      } else {
        const finished = await setRunStatus(run, { status: parsed.data.outcome, summary: parsed.data.summary }, run.actor);
        result = { status: "executed", output: { status: parsed.data.outcome } };
        // An answer that arrived before the run ended was never seen by the agent: continue now.
        if (parsed.data.outcome === "needs_input") {
          const answered = (await storage.approvalsOfRun(run.id)).filter((a) => a.status === "answered").at(-1);
          if (answered) await startContinuation(finished, answered);
        }
      }
    } else if (tool === "request_approval") {
      const parsed = requestApprovalInput.safeParse(body.input);
      if (!parsed.success) {
        result = { status: "error", message: `Invalid input for request_approval: ${zodMessage(parsed.error)}. Send { question, options?: [at least 2], target?: "type:id" }.` };
      } else {
        const approval = await createApproval(run, parsed.data, "tool");
        result = { status: "executed", output: { approvalId: approval.id } };
      }
    } else {
      const action = interaction.actions.find((a) => a.name === tool);
      if (!action || action.policy === "deny") {
        const allowed = toolsFor(interaction).map((t) => t.name).join(", ");
        result = { status: "denied", reason: `Tool "${tool}" is not available in "${interaction.name}". Use one of: ${allowed}.` };
      } else {
        result = await runAction(run, action, body.input);
      }
    }
    await storage.addDetail(runId, { kind: "tool_call", ts: ts(), tool, input: body.input, result });
    await storage.remember(scope, body.idempotencyKey, result);
    return result;
  }

  // --- proposals ------------------------------------------------------------
  async function requirePending(proposalId: string): Promise<Proposal> {
    const proposal = await storage.proposal(proposalId);
    if (!proposal) throw new EngineError(404, `Proposal ${proposalId} does not exist. Use an id from GET /proposals?target=….`);
    if (proposal.status !== "pending") {
      throw new EngineError(409, `Proposal ${proposalId} is ${proposal.status}; only pending proposals can be approved or rejected. Reload proposals.`);
    }
    return proposal;
  }

  async function setProposal(p: Proposal, status: Proposal["status"], actor: Actor): Promise<Proposal> {
    const updated = await storage.setProposalStatus(p.id, status);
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
    if (!by?.id) throw new EngineError(400, `by is required: the principal approving, e.g. { kind: "human", id: "u_1" }.`);
    const proposal = await requirePending(proposalId);
    const run = await requireRun(proposal.run);
    const interaction = interactionOf(run);
    const action = interaction.actions.find((a) => a.name === proposal.action);
    if (!action) return setProposal(proposal, "stale", by);

    // Re-validate and re-check policy: the app or the registry may have changed since.
    const parsed = action.input.safeParse(proposal.input);
    if (!parsed.success) return setProposal(proposal, "stale", by);
    const runRef = { id: run.id, interaction: run.interaction };
    const { decision, reason } = decide(action, parsed.data, run);
    if (decision === "deny") {
      throw new EngineError(403, `${reason ?? `Policy now denies ${action.name} for this input.`} The proposal cannot be applied; reject it, or change the rule and approve again.`);
    }
    try {
      if (action.check) await action.check(parsed.data);
      await action.execute(parsed.data, { run: runRef, actor: { ...run.actor, onBehalfOf: by } });
    } catch (err) {
      if (err instanceof StaleError || (err as Error)?.name === "StaleError") return setProposal(proposal, "stale", by);
      throw new EngineError(500, `Applying proposal ${proposalId} failed: ${(err as Error).message}. It is still pending; fix the action's execute and approve again.`);
    }
    const applied = await setProposal(proposal, "applied", by);
    await emit({
      artifact: proposal.target,
      change: "updated",
      actor: { ...by },
      cause: { run: run.id },
      ref: `proposal:${proposal.id}`,
      meta: { tool: action.name },
    });
    return applied;
  }

  async function reject(proposalId: string, by: Principal): Promise<Proposal> {
    if (!by?.id) throw new EngineError(400, `by is required: the principal rejecting, e.g. { kind: "human", id: "u_1" }.`);
    const proposal = await requirePending(proposalId);
    return setProposal(proposal, "rejected", by);
  }

  // --- runs -----------------------------------------------------------------
  async function cancel(runId: string, by: Principal): Promise<Run> {
    const run = await requireRun(runId);
    if (TERMINAL.has(run.status)) return run;
    return setRunStatus(run, { status: "cancelled" }, { ...by });
  }

  async function replay(runId: string): Promise<Run> {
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
    if (!ACTIVE.has(run.status)) {
      throw new EngineError(409, `Run ${run.id} is ${run.status}; only a running run can ask for approval. Ask from the run that is doing the work.`);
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
      meta: { target: approval.target!, status: "pending", source },
    });
    if (run.status === "running") await setRunStatus(run, { status: "awaiting_approval" }, run.actor);
    return approval;
  }

  async function startContinuation(previous: Run, approval: ApprovalRequest): Promise<Run | undefined> {
    const runId = id("r");
    if (!(await storage.consumeApproval(approval.id, runId))) return undefined;
    interactionOf(previous);
    const run: Run = {
      id: runId,
      interaction: previous.interaction,
      status: "queued",
      about: previous.about,
      trigger: previous.trigger,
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
    for (const due of await storage.dueApprovals(new Date().toISOString())) {
      const expired = await storage.settleApproval(due.id, "expired");
      if (!expired) continue;
      await emit({
        artifact: `approval:${due.id}`,
        change: "expired",
        actor: { kind: "system", id: "engine" },
        cause: { run: due.run },
        meta: { target: due.target!, status: "expired" },
      });
      wakeApproval(due.id);
    }
  }
  const sweeper = setInterval(() => void expireDue().catch(() => undefined), 1000);
  sweeper.unref?.();

  async function requireApproval(approvalId: string): Promise<ApprovalRequest> {
    const approval = await storage.approval(approvalId);
    if (!approval) throw new EngineError(404, `Approval ${approvalId} does not exist. Use an id from GET /approvals?target=… or from request_approval's output.`);
    return approval;
  }

  async function requestApproval(runId: string, body: { question: string; options?: string[]; target?: ArtifactRef; expiresAt?: string }) {
    const parsed = harnessApprovalInput.safeParse(body);
    if (!parsed.success) {
      throw new EngineError(400, `Invalid approval request: ${zodMessage(parsed.error)}. Send { question, options?: [at least 2], target?: "type:id", expiresAt?: ISO time }.`);
    }
    return createApproval(await requireRun(runId), parsed.data, "harness");
  }

  async function approval(approvalId: string, waitMs = 0, signal?: AbortSignal): Promise<ApprovalRequest> {
    await expireDue();
    let current = await requireApproval(approvalId);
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
      current = await requireApproval(approvalId);
    }
    // Delivered to the harness that is waiting: the asking run consumes it.
    if (waitMs > 0 && current.status === "answered" && !signal?.aborted) await storage.consumeApproval(current.id, current.run);
    return current;
  }

  async function answer(approvalId: string, body: ApprovalAnswer): Promise<ApprovalRequest> {
    if (!body?.by?.id) throw new EngineError(400, `by is required: the principal answering, e.g. { kind: "human", id: "u_1" }.`);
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
      by: { ...body.by },
      ...(body.choice ? { choice: body.choice } : {}),
      ...(body.text ? { text: body.text } : {}),
    };
    const answered = await storage.settleApproval(approvalId, "answered", answerValue);
    if (!answered) throw new EngineError(409, `Approval ${approvalId} was settled by someone else just now. Reload approvals.`);
    await emit({
      artifact: `approval:${approvalId}`,
      change: "answered",
      actor: { ...body.by },
      cause: { run: request.run },
      meta: { target: request.target!, status: "answered" },
    });
    wakeApproval(approvalId);

    const run = await storage.run(request.run);
    if (run?.status === "needs_input") {
      await startContinuation(run, answered);
    } else if (run?.status === "awaiting_approval") {
      const stillPending = (await storage.approvalsOfRun(run.id)).some((a) => a.status === "pending");
      if (!stillPending) await setRunStatus(run, { status: "running" }, { ...body.by });
    }
    return answered;
  }

  return {
    storage,
    interactions,
    replay,
    requestApproval,
    approval,
    approvals: async (target) => {
      assertArtifact(target, "target");
      await expireDue();
      return storage.approvalsFor(target);
    },
    answer,
    record,
    claim,
    callTool,
    proposals: async (target) => {
      assertArtifact(target, "target");
      return storage.proposalsFor(target);
    },
    approve,
    reject,
    runs: async (target) => {
      assertArtifact(target, "target");
      return Promise.all((await storage.runsAbout(target)).map(view));
    },
    run: async (runId) => {
      const run = await requireRun(runId);
      return { run: await view(run), detail: await storage.detail(runId) };
    },
    cancel,
    subscribe(targets, fn) {
      targets.forEach((t) => assertArtifact(t, "target"));
      const entry = { targets: new Set<string>(targets), fn };
      listeners.add(entry);
      return () => listeners.delete(entry);
    },
  };
}
