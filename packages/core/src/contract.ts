/**
 * The Substation contract.
 *
 * Everything that crosses a boundary (app <-> engine, engine <-> harness,
 * engine <-> frontend) is defined here. The engine, the TypeScript client and
 * the React package follow these types; the HTTP contract at the bottom is
 * what harnesses in any language and a future standalone engine use.
 * docs/harnesses.md walks through the lifecycle these types describe.
 *
 * Design rules (docs/design.md):
 * - An event is a change to an artifact. Reads, progress and tool calls are
 *   not events; they live in the run's own detail.
 * - The log references details; it does not copy them.
 * - Policy is enforced by the engine, never by the harness.
 */

// ---------------------------------------------------------------------------
// Artifacts and principals
// ---------------------------------------------------------------------------

/**
 * A reference to any artifact, as `type:id`. App artifacts (`doc:12`,
 * `comment:88`, `task:7`) and the OS's own artifacts (`run:r_1`,
 * `proposal:p_1`, `schedule:s_1`) use the same form. Surface-specific
 * artifacts carry their origin, e.g. `slack:thread:C123.456`.
 */
export type ArtifactRef = `${string}:${string}`;

/** The form every artifact reference must have: `type:id`, no whitespace. */
export const ARTIFACT_REF_PATTERN = /^[a-z][a-z0-9_-]*(:[^:\s]+)+$/i;

/** True for a well-formed artifact reference such as `doc:contract`. */
export function isArtifactRef(value: unknown): value is ArtifactRef {
  return typeof value === "string" && ARTIFACT_REF_PATTERN.test(value);
}

/**
 * Split a reference at its last colon: `comment:c_1` -> `{ type: "comment",
 * id: "c_1" }`; `slack:thread:C1.2` -> `{ type: "slack:thread", id: "C1.2" }`.
 * Resolvers and actions use this rather than parsing refs by hand.
 */
export function parseArtifact(ref: ArtifactRef): { type: string; id: string } {
  const at = ref.lastIndexOf(":");
  return { type: ref.slice(0, at), id: ref.slice(at + 1) };
}

/**
 * Every engine response carries this header. A client that gets a response
 * without it is talking to some other server (usually: the URL is missing the
 * mount path, e.g. `/substation`).
 */
export const ENGINE_HEADER = "x-substation";
/**
 * The version of this contract, sent as the ENGINE_HEADER's value. A client
 * built for another version refuses to talk to the engine, with the fix.
 * Bump it on any breaking change to a route, a body or a response.
 */
export const CONTRACT_VERSION = "1";

export type PrincipalKind = "human" | "agent" | "system";

/** A person, an agent or the system, the same across every surface. */
export interface Principal {
  kind: PrincipalKind;
  id: string;
  name?: string;
}

/** Who made a change, and on whose behalf when an agent acts for a human. */
export interface Actor extends Principal {
  onBehalfOf?: Principal;
}

// ---------------------------------------------------------------------------
// Event log
// ---------------------------------------------------------------------------

/** `created`, `updated`, `deleted`, or a domain verb such as `assigned`. */
export type Change = "created" | "updated" | "deleted" | (string & {});

/**
 * One entry in the append-only event log: a change to an artifact.
 * Shape: seq · ts · artifact · change · actor · cause · ref.
 */
export interface LogEvent {
  /** Monotonic sequence number, assigned by the engine. */
  seq: number;
  /** ISO 8601 timestamp, assigned by the engine. */
  ts: string;
  artifact: ArtifactRef;
  change: Change;
  actor: Actor;
  /** The event or run that led to this one; gives causality chains. */
  cause?: { event?: number; run?: string };
  /** Pointer to the details (a document version, a diff ID, the comment). */
  ref?: string;
  /**
   * Small scalar fields used only for filtering triggers and views
   * (e.g. `{ mentionsAgent: true }`). Never content: strings are capped at 200
   * characters.
   *
   * `meta.target` routes an event to the artifact it concerns: a stream for
   * `thread:t_1` also carries events whose `meta.target` is `thread:t_1`. Set it
   * on events your app records (a new comment targets its thread); the engine
   * sets it on its own artifacts (runs, proposals, approval requests).
   */
  meta?: Record<string, string | number | boolean>;
}

/** What an app, a harness or a human submits; the engine assigns seq and ts. */
export interface EventInput extends Omit<LogEvent, "seq" | "ts"> {
  /** Makes retries safe: the same key never creates a second event. */
  idempotencyKey?: string;
}

/** The event type used in triggers: `<artifact type>.<change>`, e.g. `comment.created`. */
export type EventType = `${string}.${string}`;

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------

/**
 * - `auto`: execute immediately.
 * - `propose`: store a proposal for a human to approve; the agent continues.
 * - `deny`: never available; the tool is not even shown to the agent.
 */
export type PolicyDecision = "auto" | "propose" | "deny";

/**
 * A decision with the reason for it, e.g. which rule matched. The reason is
 * returned to the agent with the tool result and kept in the run's detail.
 */
export interface PolicyVerdict {
  decision: PolicyDecision;
  reason?: string;
}

/**
 * A fixed decision, or one that depends on the input and who is asking (e.g.
 * rules the app's users configure). A function is evaluated on every call and
 * again when a proposal is approved. It must be synchronous. The engine fails
 * closed: a function that throws or returns anything but a decision denies.
 * One verdict covers the whole call: when parts of one input need different
 * outcomes, say in the action's description that the agent should split them
 * into separate calls.
 */
export type Policy<I = unknown> =
  | PolicyDecision
  | ((input: I, ctx: PolicyContext) => PolicyDecision | PolicyVerdict);

export interface PolicyContext {
  /** The agent, acting on behalf of the human who triggered the run. */
  actor: Actor;
  run: RunRef;
  /** Set when a human is approving a proposal: the person approving. */
  approvedBy?: Principal;
}

// ---------------------------------------------------------------------------
// Runs and proposals (the OS's own artifacts)
// ---------------------------------------------------------------------------

export type RunStatus =
  | "queued"
  | "running"
  /** The harness is paused waiting on an answer to an approval request. */
  | "awaiting_approval"
  | "needs_input"
  | "done"
  | "failed"
  | "cancelled";

export interface RunRef {
  id: string;
  interaction: string;
  /**
   * The artifact the run is about: the triggering event's artifact, e.g.
   * `comment:c_1`. Policies and actions use it to keep the agent to the
   * thing it was asked about.
   */
  about: ArtifactRef;
}

export interface Run extends RunRef {
  status: RunStatus;
  /** The log event that triggered the run: the first of `inputs`. */
  trigger: number;
  /**
   * The events this run handles, oldest first. More than one when events of
   * the same group arrived while the run was still queued (docs/design.md, "Input and queueing").
   */
  inputs: number[];
  /** The interaction's `trigger.group` for the first input (default: its artifact). One run per interaction and group is active at a time. */
  group: ArtifactRef;
  /** The agent doing the work, acting on behalf of the triggering human. */
  actor: Actor;
  /** Harness that claimed the run, once claimed. */
  harness?: string;
  createdAt: string;
  /** Final summary from `finish`. */
  summary?: string;
  /** Set on a continuation run: the run it continues and the answered approval that started it. */
  continues?: { run: string; approval: string };
  /** Claimed by a harness that takes new input mid-run (`ClaimBody.midRun`). */
  midRun?: boolean;
  /**
   * Events of this run's group that arrived while it was running and that the
   * agent has not seen yet. Delivered when the agent calls finish (outcome
   * done); then they join `inputs` (docs/design.md, "Input and queueing").
   */
  pending?: number[];
}

/**
 * Entries in a run's own detail. Not log events: they record what the agent
 * read and did, one click deeper than the log.
 */
export type RunDetailEntry =
  | { kind: "progress"; ts: string; message: string }
  /** The prompt the engine compiled when the run was claimed, and the tools it offered. */
  | { kind: "prompt"; ts: string; system: string; user: string; tools: string[]; cuts?: PromptCut[] }
  /** `target`: the artifact an applied or proposed action acted on. `readOnly`: the action only reads (it logged no event). */
  | { kind: "tool_call"; ts: string; tool: string; input: unknown; result: ToolResult; target?: ArtifactRef; readOnly?: true; label?: string };

/** A run as the UI shows it: the run plus its latest progress line. */
export interface RunView extends Run {
  progress?: string;
}

/**
 * `pending` until a human acts; `approved` while the approved action is being
 * applied; then `applied`, or `stale` when its `check` failed against current
 * data. `rejected` when a human rejects it.
 */
export type ProposalStatus = "pending" | "approved" | "rejected" | "applied" | "stale";

export interface Proposal {
  id: string;
  run: string;
  action: string;
  input: unknown;
  /** The artifact the proposal acts on; the UI renders it there. */
  target: ArtifactRef;
  status: ProposalStatus;
  /** Copied from a top-level `rationale: string` in the action's input, when it has one. */
  rationale?: string;
  /** Set when the proposal went `stale`: why it could not be applied (the check's message). */
  staleReason?: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Approval requests (the agent asking first)
// ---------------------------------------------------------------------------

/**
 * The agent asking a human before it acts ("rewrite or just flag it?"). Not a
 * policy approval: those are proposals. The engine owns the request (logged as
 * `approval:<id>` created / answered / expired, shown at `target`); the harness
 * owns pausing and resuming.
 */
export type ApprovalStatus = "pending" | "answered" | "expired";

export interface ApprovalAnswer {
  /** One of `options`, when the request has options. */
  choice?: string;
  /** Free text, when the request has no options (or as a note with a choice). */
  text?: string;
  by: Principal;
}

export interface ApprovalRequest {
  id: string;
  run: string;
  question: string;
  /** Buttons in the UI; free text if absent. */
  options?: string[];
  /** Where the UI shows it (thread, task, doc). The run's `about` unless the asker chose another. */
  target: ArtifactRef;
  /** A native harness hook (`POST /runs/:runId/approvals`), or the `request_approval` fallback tool. */
  source: "harness" | "tool";
  status: ApprovalStatus;
  answer?: ApprovalAnswer;
  /** The run that received the answer: the asking run (its harness was waiting) or the continuation run. */
  consumedBy?: string;
  createdAt: string;
  expiresAt?: string;
}

/** Added to a continuation run's context package. */
export interface Continuation {
  previousRun: { id: string; summary?: string };
  approval: ApprovalRequest;
}

// ---------------------------------------------------------------------------
// Tools as the agent sees them
// ---------------------------------------------------------------------------

/** A JSON Schema object, as produced from a zod schema. */
export type JsonSchema = Record<string, unknown>;

/**
 * A tool as delivered to a harness: plain data, convertible to LangGraph,
 * Pi, Hermes or MCP tool formats. `deny` tools are never included.
 */
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  /**
   * `auto`: applied when called. `propose`: becomes a proposal a human
   * approves. `dynamic`: the action's policy function decides per call
   * (applied, proposed or denied); the result says which.
   */
  policy: Exclude<PolicyDecision, "deny"> | "dynamic";
}

/**
 * What a tool call did. `reason`: the policy's reason for the decision, when
 * it gave one. `text`: what the model sees, worded by the engine; adapters
 * send it verbatim (flagged as an error for `denied` and `error`).
 */
export type ToolResult =
  | { status: "executed"; output: unknown; reason?: string; text: string }
  | { status: "proposed"; proposalId: string; reason?: string; text: string }
  | { status: "denied"; reason: string; text: string }
  /**
   * `code: "run_ended"`: the run is no longer active; the harness should stop the agent.
   * `code: "new_input"`: finish was refused because new input arrived; `text` carries it.
   * The agent handles it and calls finish again; when the harness itself called finish,
   * it gives `text` to the agent as the next user message.
   */
  | { status: "error"; message: string; code?: "run_ended" | "new_input"; text: string };

/** A tool result before the engine words it for the model. */
export type ToolOutcome = ToolResult extends infer R ? (R extends unknown ? Omit<R, "text"> : never) : never;

/**
 * Built-in tools. `request_approval` is the fallback for harnesses without a
 * native "ask the user" tool: a harness that has one names it at claim
 * (`ask`), gets no `request_approval`, and maps its tool to
 * `client.requestApproval()` (AGENTS.md rule 11).
 */
export const BUILTIN_TOOLS = ["report_progress", "finish", "request_approval"] as const;
export type BuiltinTool = (typeof BUILTIN_TOOLS)[number];

export type FinishOutcome = "done" | "needs_input" | "failed";

// ---------------------------------------------------------------------------
// What a harness receives
// ---------------------------------------------------------------------------

/** A context section the engine cut to its resolver's `maxChars`. */
export interface PromptCut {
  section: string;
  /** Characters left out. */
  chars: number;
}

/**
 * The prompt, compiled by the engine (docs/design.md, "The prompt"). Harnesses
 * use `system` as the system prompt and `user` as the first user message.
 */
export interface CompiledPrompt {
  system: string;
  user: string;
  /** Context sections cut to their budget, if any. */
  cuts?: PromptCut[];
}

/**
 * Everything an agent needs to start: the compiled prompt and the tools it may
 * use. The structured fields the prompt was compiled from are included for
 * tools and UIs; harnesses use `prompt`.
 */
export interface ContextPackage {
  run: RunRef;
  onBehalfOf: Principal;
  prompt: CompiledPrompt;
  /** The events this run handles, oldest first. */
  inputs: LogEvent[];
  /** Output of the interaction's context resolvers, keyed by resolver name. */
  context: Record<string, unknown>;
  instructions: string;
  /** The interaction's actions (minus `deny`) plus the built-ins; `request_approval` only when the harness named no `ask` tool. */
  tools: ToolSpec[];
  /** Present when this run continues an earlier one after an approval was answered. */
  continuation?: Continuation;
}

// ---------------------------------------------------------------------------
// HTTP contract
// ---------------------------------------------------------------------------

/** What a harness worker sends to claim work. */
export interface ClaimBody {
  /** Name of this harness, recorded on claimed runs. */
  harness: string;
  /** Only claim runs of these interactions. */
  interactions?: string[];
  /** The harness's own "ask the user" tool, e.g. `AskUserQuestion` or `clarify`. Omit when it has none. */
  ask?: string;
  /**
   * The harness can give the agent a new user message in the same run. Events
   * that arrive while its run works then join that run instead of the next one,
   * and reach the agent when it calls finish (a `new_input` result). Omit when
   * the harness's loop always stops at finish.
   */
  midRun?: boolean;
}

/** Every non-2xx response: a message that states the fix. */
export interface ErrorBody {
  error: string;
}

/** The first SSE message on every stream (`event: ready`): the log position the stream is live from. */
export interface StreamReady {
  seq: number;
}

/**
 * The language-neutral contract. In v0 the engine is embedded in the app's
 * Node process and serves these routes under a mount path (default
 * `/substation`); a standalone engine serves the same routes. Request bodies are
 * JSON objects sent with `Content-Type: application/json`; errors are
 * `ErrorBody`. Routes marked [harness] are for harness workers; the rest are
 * for the app and its UI.
 */
export interface HttpContract {
  /**
   * [harness] Ask for work (long poll, about 20 s). Returns null when nothing
   * is queued; call again. `ask`: the name of the harness's own "ask the user"
   * tool (e.g. `AskUserQuestion`), if it has one; the package then has no
   * `request_approval` and the prompt tells the agent to ask with `ask`.
   */
  "POST /runs/claim": {
    body: ClaimBody;
    response: ContextPackage | null;
  };
  /**
   * [harness] Call a tool. The engine applies policy and executes or proposes.
   * Use the model's tool call id as `idempotencyKey` (unique within the run).
   */
  "POST /runs/:runId/tools/:tool": {
    body: { input: unknown; idempotencyKey: string };
    response: ToolResult;
  };
  /** Frontend or app records a change (e.g. a comment was created). */
  "POST /events": {
    body: EventInput;
    response: LogEvent;
  };
  /**
   * Live event stream for one or more artifacts (SSE). Repeat `target` for
   * several. Matches `event.artifact` or `event.meta.target`. Each message is a
   * LogEvent with `id: <seq>`. The first message is `event: ready` (StreamReady).
   * To resume without gaps, reconnect with `?after=<last seq>` or the
   * Last-Event-ID header; events after that seq are sent before `ready`.
   */
  "GET /events/stream?target=:artifact&after=:seq": {
    body: never;
    response: LogEvent; // one per SSE message
  };
  /** Current state on load, so nothing is lost on reload. */
  "GET /proposals?target=:artifact": {
    body: never;
    response: Proposal[];
  };
  "POST /proposals/:proposalId/approve": {
    body: { by: Principal };
    response: Proposal;
  };
  "POST /proposals/:proposalId/reject": {
    body: { by: Principal };
    response: Proposal;
  };
  /** Runs about an artifact, newest first, so the UI can show status on load. */
  "GET /runs?target=:artifact": {
    body: never;
    response: RunView[];
  };
  /** One run with its detail (progress lines and tool calls). */
  "GET /runs/:runId": {
    body: never;
    response: { run: RunView; detail: RunDetailEntry[] };
  };
  /**
   * [harness] An adapter creates an approval request from its native hook. Sets
   * the run to `awaiting_approval`. One open request per run at a time.
   */
  "POST /runs/:runId/approvals": {
    body: { question: string; options?: string[]; target?: ArtifactRef; expiresAt?: string };
    response: ApprovalRequest;
  };
  /**
   * [harness] The harness is still working on the run: renews its lease. Send it
   * every 30 s or so while the model thinks (the work loops in both clients do).
   * The response says whether the run is still active; stop working on it if not.
   */
  "POST /runs/:runId/heartbeat": {
    body: Record<string, never>;
    response: { status: RunStatus; active: boolean };
  };
  /**
   * [harness] Long-poll for the answer: returns when answered or expired, or
   * after `wait` ms (max 60 s) with the request as is. A long-poll that returns
   * an answer delivers it to the asking run, so it starts no continuation run.
   */
  "GET /approvals/:approvalId?wait=:ms": {
    body: never;
    response: ApprovalRequest;
  };
  /** The app records the human's answer. A run that ended `needs_input` gets a continuation run. */
  "POST /approvals/:approvalId/answer": {
    body: ApprovalAnswer;
    response: ApprovalRequest;
  };
  /** Approval requests shown at an artifact, for the UI on load. */
  "GET /approvals?target=:artifact": {
    body: never;
    response: ApprovalRequest[];
  };
  /** Stops a run. Its open approval requests expire; a harness's next tool call gets `code: "run_ended"`. */
  "POST /runs/:runId/cancel": {
    body: { by: Principal };
    response: Run;
  };
}

export type Route = keyof HttpContract;
