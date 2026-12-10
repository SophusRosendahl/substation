/**
 * The agentos contract.
 *
 * Everything that crosses a boundary (app <-> engine, engine <-> harness,
 * engine <-> frontend) is defined here. The engine, the TypeScript SDK, the
 * React package and the Python client all follow these types; the HTTP
 * contract at the bottom is what harnesses and a future standalone engine use.
 *
 * Design rules (see the decision log):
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
   * (e.g. `{ mentionsAgent: true }`). Never content.
   *
   * The engine sets `meta.target` on events about its own artifacts (runs,
   * proposals) to the app artifact they concern, so a stream for `doc:12`
   * also carries the proposals and runs that act on it.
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

/** A fixed decision, or one that depends on the input and who is asking. */
export type Policy<I = unknown> =
  | PolicyDecision
  | ((input: I, ctx: PolicyContext) => PolicyDecision);

export interface PolicyContext {
  actor: Actor;
  run: RunRef;
}

// ---------------------------------------------------------------------------
// Runs and proposals (the OS's own artifacts)
// ---------------------------------------------------------------------------

export type RunStatus =
  | "queued"
  | "running"
  | "needs_input"
  | "done"
  | "failed"
  | "cancelled";

export interface RunRef {
  id: string;
  interaction: string;
}

export interface Run extends RunRef {
  status: RunStatus;
  /** The artifact the run is about: the triggering event's artifact, e.g. `comment:c_1`. */
  about: ArtifactRef;
  /** The log event that triggered the run. */
  trigger: number;
  /** The agent doing the work, acting on behalf of the triggering human. */
  actor: Actor;
  /** Harness that claimed the run, once claimed. */
  harness?: string;
  createdAt: string;
  /** Final summary from `finish`. */
  summary?: string;
}

/**
 * Entries in a run's own detail. Not log events: they record what the agent
 * read and did, one click deeper than the log.
 */
export type RunDetailEntry =
  | { kind: "progress"; ts: string; message: string }
  | { kind: "tool_call"; ts: string; tool: string; input: unknown; result: ToolResult };

/** A run as the UI shows it: the run plus its latest progress line. */
export interface RunView extends Run {
  progress?: string;
}

export type ProposalStatus = "pending" | "approved" | "rejected" | "applied" | "stale";

export interface Proposal {
  id: string;
  run: string;
  action: string;
  input: unknown;
  /** The artifact the proposal acts on; the UI renders it there. */
  target: ArtifactRef;
  status: ProposalStatus;
  rationale?: string;
  createdAt: string;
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
  policy: Exclude<PolicyDecision, "deny">;
  /** The artifact type this tool acts on, e.g. `doc` or `task`. */
  targetType?: string;
}

export type ToolResult =
  | { status: "executed"; output: unknown }
  | { status: "proposed"; proposalId: string }
  | { status: "denied"; reason: string }
  | { status: "error"; message: string };

/** Built-in tools every run gets, whatever the interaction. */
export const BUILTIN_TOOLS = ["report_progress", "finish"] as const;
export type BuiltinTool = (typeof BUILTIN_TOOLS)[number];

export type FinishOutcome = "done" | "needs_input" | "failed";

// ---------------------------------------------------------------------------
// What a harness receives
// ---------------------------------------------------------------------------

/**
 * Everything an agent needs to start: who it acts for, the resolved context,
 * its instructions (the tail prompt) and the tools it may use.
 */
export interface ContextPackage {
  run: RunRef;
  onBehalfOf: Principal;
  /** Output of the interaction's context resolvers, keyed by resolver name. */
  context: Record<string, unknown>;
  instructions: string;
  tools: ToolSpec[];
}

// ---------------------------------------------------------------------------
// HTTP contract
// ---------------------------------------------------------------------------

/**
 * The language-neutral contract. In v0 the engine is embedded in the app's
 * Node process and serves these routes under a mount path (default
 * `/agentos`); a standalone engine serves the same routes.
 */
export interface HttpContract {
  /** Harness asks for work (long poll). Returns null when nothing is queued. */
  "POST /runs/claim": {
    body: { harness: string; interactions?: string[] };
    response: ContextPackage | null;
  };
  /** Harness calls a tool. The engine applies policy and executes or proposes. */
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
   * several. Matches `event.artifact` or `event.meta.target`.
   */
  "GET /events/stream?target=:artifact": {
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
    body: { by: Principal; reason?: string };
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
  "POST /runs/:runId/cancel": {
    body: { by: Principal };
    response: Run;
  };
}

export type Route = keyof HttpContract;
