/**
 * Storage adapter. The engine only talks to this interface, so a Postgres or
 * remote adapter can replace SQLite without touching the engine. Methods are
 * async for that reason, even though node:sqlite is synchronous.
 *
 * What an adapter must guarantee: `claimRun`, `updateRun` with `from`,
 * `setProposalStatus` with `from`, `settleApproval` and `consumeApproval` are
 * atomic compare-and-set operations (one conditional UPDATE each), and
 * `appendEvent` assigns strictly increasing seq numbers.
 */
import { createRequire } from "node:module";
import type { DatabaseSync as Database } from "node:sqlite";
import type {
  ApprovalAnswer,
  ApprovalRequest,
  ApprovalStatus,
  ArtifactRef,
  LogEvent,
  Proposal,
  ProposalStatus,
  Run,
  RunDetailEntry,
  RunStatus,
} from "@substation-ai/core";

export interface Storage {
  /** Appends an event and assigns seq and ts. */
  appendEvent(event: Omit<LogEvent, "seq" | "ts">): Promise<LogEvent>;
  event(seq: number): Promise<LogEvent | undefined>;
  /** Events whose artifact or meta.target is one of `targets`, after `afterSeq`. */
  eventsFor(targets: ArtifactRef[], afterSeq?: number): Promise<LogEvent[]>;
  /** The highest seq in the log, 0 when empty. */
  latestSeq(): Promise<number>;
  /** All events in order, for replay and debugging. */
  allEvents(afterSeq?: number): Promise<LogEvent[]>;

  insertRun(run: Run): Promise<void>;
  run(id: string): Promise<Run | undefined>;
  runsAbout(about: ArtifactRef): Promise<Run[]>;
  /**
   * Updates a run. With `from`, only if its status is one of them (atomic).
   * Returns undefined if the run does not exist or its status did not match.
   */
  updateRun(id: string, patch: Partial<Pick<Run, "status" | "harness" | "summary">>, from?: RunStatus[]): Promise<Run | undefined>;
  /**
   * Atomically moves the oldest queued run (optionally limited to
   * `interactions`) to `running`, skipping runs whose interaction and group
   * already have a run `running` or `awaiting_approval`.
   */
  claimRun(harness: string, interactions?: string[], options?: { midRun?: boolean }): Promise<Run | undefined>;
  /**
   * Atomically adds event `seq` to the newest queued run of this interaction
   * and group that has fewer than `max` inputs. Returns the updated run, or
   * undefined when there is none (then the caller starts a new run).
   */
  joinQueuedRun(interaction: string, group: ArtifactRef, seq: number, max: number): Promise<Run | undefined>;
  /**
   * Atomically adds event `seq` to the `pending` inputs of the active
   * (`running` or `awaiting_approval`) mid-run run of this interaction and
   * group, if its inputs and pending inputs number fewer than `max`. Returns
   * the updated run, or undefined when there is none.
   */
  joinActiveRun(interaction: string, group: ArtifactRef, seq: number, max: number): Promise<Run | undefined>;
  /**
   * Atomically clears a run's `pending` inputs and returns them (oldest first;
   * empty if none). With `addToInputs`, they are appended to its `inputs`.
   */
  takePending(id: string, addToInputs: boolean): Promise<number[]>;
  /** Records harness activity on a run (a claim, a tool call, a long-poll), for the run lease. */
  touchRun(id: string): Promise<void>;
  /** Runs in one of `statuses` with no activity since `before` (ISO time). */
  inactiveRuns(statuses: RunStatus[], before: string): Promise<Run[]>;

  addDetail(runId: string, entry: RunDetailEntry): Promise<void>;
  detail(runId: string): Promise<RunDetailEntry[]>;
  /** The run's latest progress line, if any. */
  lastProgress(runId: string): Promise<string | undefined>;

  insertProposal(proposal: Proposal): Promise<void>;
  proposal(id: string): Promise<Proposal | undefined>;
  proposalsFor(target: ArtifactRef): Promise<Proposal[]>;
  /** With `from`, only if its status is one of them (atomic). Returns undefined if nothing matched. */
  /** `staleReason` is stored with a move to `stale`. */
  setProposalStatus(id: string, status: ProposalStatus, from?: ProposalStatus[], staleReason?: string): Promise<Proposal | undefined>;
  /** Proposals whose status has been `approved` since before `before` (ISO time): their apply was cut off. */
  approvedBefore(before: string): Promise<Proposal[]>;

  insertApproval(approval: ApprovalRequest): Promise<void>;
  approval(id: string): Promise<ApprovalRequest | undefined>;
  approvalsFor(target: ArtifactRef): Promise<ApprovalRequest[]>;
  approvalsOfRun(runId: string): Promise<ApprovalRequest[]>;
  /** Moves a pending request to `answered` or `expired`. Returns undefined if it was no longer pending. */
  settleApproval(id: string, status: Exclude<ApprovalStatus, "pending">, answer?: ApprovalAnswer): Promise<ApprovalRequest | undefined>;
  /** Pending requests whose expiresAt is at or before `now`. */
  dueApprovals(now: string): Promise<ApprovalRequest[]>;
  /**
   * Marks an answered request as consumed by `runId`: either the run that asked
   * (its harness received the answer) or the continuation run it started.
   * Returns false if it was already consumed, so it is acted on once.
   */
  consumeApproval(approvalId: string, runId: string): Promise<boolean>;

  /** Stored result for an idempotency key in a scope (`event`, `run:<id>`), if any. */
  idempotent(scope: string, key: string): Promise<unknown | undefined>;
  remember(scope: string, key: string, result: unknown): Promise<void>;

  /** Releases the connection. Optional. */
  close?(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  artifact TEXT NOT NULL,
  change TEXT NOT NULL,
  actor TEXT NOT NULL,
  cause TEXT,
  ref TEXT,
  meta TEXT,
  target TEXT
);
CREATE INDEX IF NOT EXISTS events_artifact ON events(artifact, seq);
CREATE INDEX IF NOT EXISTS events_target ON events(target, seq);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  interaction TEXT NOT NULL,
  status TEXT NOT NULL,
  about TEXT NOT NULL,
  trigger_seq INTEGER NOT NULL,
  actor TEXT NOT NULL,
  harness TEXT,
  created_at TEXT NOT NULL,
  summary TEXT
);
CREATE INDEX IF NOT EXISTS runs_queue ON runs(status, created_at);
CREATE INDEX IF NOT EXISTS runs_about ON runs(about);
CREATE TABLE IF NOT EXISTS run_detail (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  entry TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS run_detail_run ON run_detail(run_id, id);
CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  input TEXT NOT NULL,
  target TEXT NOT NULL,
  status TEXT NOT NULL,
  rationale TEXT,
  stale_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS proposals_target ON proposals(target);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  question TEXT NOT NULL,
  options TEXT,
  target TEXT,
  source TEXT NOT NULL,
  status TEXT NOT NULL,
  answer TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  consumed_by TEXT
);
CREATE INDEX IF NOT EXISTS approvals_target ON approvals(target);
CREATE INDEX IF NOT EXISTS approvals_run ON approvals(run_id);
CREATE INDEX IF NOT EXISTS approvals_due ON approvals(status, expires_at);
CREATE TABLE IF NOT EXISTS idempotency (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  result TEXT NOT NULL,
  PRIMARY KEY (scope, key)
);
`;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? undefined : String(v));
const json = <T>(v: unknown): T | undefined => (v == null ? undefined : (JSON.parse(String(v)) as T));

function toEvent(r: Row): LogEvent {
  const e: LogEvent = {
    seq: Number(r.seq),
    ts: String(r.ts),
    artifact: r.artifact as ArtifactRef,
    change: String(r.change),
    actor: JSON.parse(String(r.actor)),
  };
  const cause = json<LogEvent["cause"]>(r.cause);
  const meta = json<LogEvent["meta"]>(r.meta);
  if (cause) e.cause = cause;
  if (r.ref != null) e.ref = String(r.ref);
  if (meta) e.meta = meta;
  return e;
}

function toRun(r: Row): Run {
  const run: Run = {
    id: String(r.id),
    interaction: String(r.interaction),
    status: r.status as RunStatus,
    about: r.about as ArtifactRef,
    trigger: Number(r.trigger_seq),
    // Runs stored before grouping existed: one input, grouped by their artifact.
    inputs: json<number[]>(r.inputs) ?? [Number(r.trigger_seq)],
    group: (str(r.group_key) ?? String(r.about)) as ArtifactRef,
    actor: JSON.parse(String(r.actor)),
    createdAt: String(r.created_at),
  };
  const harness = str(r.harness);
  const summary = str(r.summary);
  const continues = json<Run["continues"]>(r.continues);
  if (harness) run.harness = harness;
  if (summary) run.summary = summary;
  if (Number(r.mid_run) === 1) run.midRun = true;
  const pending = json<number[]>(r.pending);
  if (pending?.length) run.pending = pending;
  if (continues) run.continues = continues;
  return run;
}

function toApproval(r: Row): ApprovalRequest {
  const a: ApprovalRequest = {
    id: String(r.id),
    run: String(r.run_id),
    question: String(r.question),
    target: r.target as ArtifactRef,
    source: r.source as ApprovalRequest["source"],
    status: r.status as ApprovalStatus,
    createdAt: String(r.created_at),
  };
  const options = json<string[]>(r.options);
  const answer = json<ApprovalAnswer>(r.answer);
  if (options) a.options = options;
  if (answer) a.answer = answer;
  if (r.expires_at != null) a.expiresAt = String(r.expires_at);
  if (r.consumed_by != null) a.consumedBy = String(r.consumed_by);
  return a;
}

function toProposal(r: Row): Proposal {
  const p: Proposal = {
    id: String(r.id),
    run: String(r.run_id),
    tool: String(r.tool),
    input: JSON.parse(String(r.input)),
    target: r.target as ArtifactRef,
    status: r.status as ProposalStatus,
    createdAt: String(r.created_at),
  };
  const rationale = str(r.rationale);
  if (rationale) p.rationale = rationale;
  const staleReason = str(r.stale_reason);
  if (staleReason) p.staleReason = staleReason;
  return p;
}

/** Loads node:sqlite without Node's "SQLite is an experimental feature" warning: the first line a developer would see, about nothing they can act on. */
function loadSqlite(): new (path: string) => Database {
  const warn = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: never[]) => {
    if (!String(warning).includes("SQLite")) warn.call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return (createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite")).DatabaseSync;
  } finally {
    process.emitWarning = warn;
  }
}

/** SQLite storage on `node:sqlite` (no native build). Pass `:memory:` for tests. */
export function sqliteStorage(path: string): Storage {
  const DatabaseSync = loadSqlite();
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  // Migrations for logs created before a column existed.
  const runColumns = (db.prepare("PRAGMA table_info(runs)").all() as Row[]).map((c) => c.name);
  if (!runColumns.includes("continues")) db.exec("ALTER TABLE runs ADD COLUMN continues TEXT");
  if (!runColumns.includes("active_at")) db.exec("ALTER TABLE runs ADD COLUMN active_at TEXT");
  if (!runColumns.includes("group_key")) db.exec("ALTER TABLE runs ADD COLUMN group_key TEXT");
  if (!runColumns.includes("inputs")) db.exec("ALTER TABLE runs ADD COLUMN inputs TEXT");
  if (!runColumns.includes("mid_run")) db.exec("ALTER TABLE runs ADD COLUMN mid_run INTEGER");
  if (!runColumns.includes("pending")) db.exec("ALTER TABLE runs ADD COLUMN pending TEXT");
  const proposalColumns = (db.prepare("PRAGMA table_info(proposals)").all() as Row[]).map((c) => c.name);
  // Before the rename of action to tool: carry an older database over.
  if (proposalColumns.includes("action") && !proposalColumns.includes("tool")) db.exec("ALTER TABLE proposals RENAME COLUMN action TO tool");
  if (!proposalColumns.includes("stale_reason")) db.exec("ALTER TABLE proposals ADD COLUMN stale_reason TEXT");
  if (!proposalColumns.includes("updated_at")) db.exec("ALTER TABLE proposals ADD COLUMN updated_at TEXT");
  const statusIn = (list: string[]) => list.map(() => "?").join(",");

  return {
    async appendEvent(input) {
      const ts = new Date().toISOString();
      const target = typeof input.meta?.target === "string" ? input.meta.target : null;
      const r = db
        .prepare(
          `INSERT INTO events (ts, artifact, change, actor, cause, ref, meta, target)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq`,
        )
        .get(
          ts,
          input.artifact,
          input.change,
          JSON.stringify(input.actor),
          input.cause ? JSON.stringify(input.cause) : null,
          input.ref ?? null,
          input.meta ? JSON.stringify(input.meta) : null,
          target,
        ) as Row;
      const e: LogEvent = { seq: Number(r.seq), ts, artifact: input.artifact, change: input.change, actor: input.actor };
      if (input.cause) e.cause = input.cause;
      if (input.ref != null) e.ref = input.ref;
      if (input.meta) e.meta = input.meta;
      return e;
    },
    async event(seq) {
      const r = db.prepare("SELECT * FROM events WHERE seq = ?").get(seq) as Row | undefined;
      return r ? toEvent(r) : undefined;
    },
    async eventsFor(targets, afterSeq = 0) {
      if (targets.length === 0) return [];
      const marks = targets.map(() => "?").join(",");
      const rows = db
        .prepare(
          `SELECT * FROM events WHERE seq > ? AND (artifact IN (${marks}) OR target IN (${marks})) ORDER BY seq`,
        )
        .all(afterSeq, ...targets, ...targets) as Row[];
      return rows.map(toEvent);
    },
    async latestSeq() {
      const r = db.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM events").get() as Row;
      return Number(r.seq);
    },
    async allEvents(afterSeq = 0) {
      return (db.prepare("SELECT * FROM events WHERE seq > ? ORDER BY seq").all(afterSeq) as Row[]).map(toEvent);
    },

    async insertRun(run) {
      db.prepare(
        `INSERT INTO runs (id, interaction, status, about, trigger_seq, actor, harness, created_at, summary, continues, group_key, inputs)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        run.id,
        run.interaction,
        run.status,
        run.about,
        run.trigger,
        JSON.stringify(run.actor),
        run.harness ?? null,
        run.createdAt,
        run.summary ?? null,
        run.continues ? JSON.stringify(run.continues) : null,
        run.group,
        JSON.stringify(run.inputs),
      );
    },
    async run(id) {
      const r = db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as Row | undefined;
      return r ? toRun(r) : undefined;
    },
    async runsAbout(about) {
      return (
        db.prepare("SELECT * FROM runs WHERE about = ? ORDER BY created_at DESC, rowid DESC").all(about) as Row[]
      ).map(toRun);
    },
    async updateRun(id, patch, from) {
      const guard = from ? `AND status IN (${statusIn(from)})` : "";
      const r = db
        .prepare(
          `UPDATE runs SET status = COALESCE(?, status), harness = COALESCE(?, harness), summary = COALESCE(?, summary)
           WHERE id = ? ${guard} RETURNING *`,
        )
        .get(patch.status ?? null, patch.harness ?? null, patch.summary ?? null, id, ...(from ?? [])) as Row | undefined;
      return r ? toRun(r) : undefined;
    },
    async claimRun(harness, interactions, options) {
      const filter = interactions?.length ? `AND interaction IN (${statusIn(interactions)})` : "";
      const r = db
        .prepare(
          `UPDATE runs SET status = 'running', harness = ?, active_at = ?, mid_run = ?
           WHERE id = (
             SELECT q.id FROM runs q WHERE q.status = 'queued' ${filter.replace("interaction", "q.interaction")}
               AND NOT EXISTS (
                 SELECT 1 FROM runs a WHERE a.status IN ('running', 'awaiting_approval')
                   AND a.interaction = q.interaction
                   AND COALESCE(a.group_key, a.about) = COALESCE(q.group_key, q.about))
             ORDER BY q.created_at, q.rowid LIMIT 1)
           RETURNING *`,
        )
        .get(harness, new Date().toISOString(), options?.midRun ? 1 : 0, ...(interactions ?? [])) as Row | undefined;
      return r ? toRun(r) : undefined;
    },
    async joinQueuedRun(interaction, group, seq, max) {
      const r = db
        .prepare(
          `UPDATE runs SET inputs = json_insert(COALESCE(inputs, json_array(trigger_seq)), '$[#]', ?)
           WHERE id = (
             SELECT id FROM runs WHERE status = 'queued' AND interaction = ? AND COALESCE(group_key, about) = ?
               AND json_array_length(COALESCE(inputs, json_array(trigger_seq))) < ?
             ORDER BY created_at DESC, rowid DESC LIMIT 1)
           RETURNING *`,
        )
        .get(seq, interaction, group, max) as Row | undefined;
      return r ? toRun(r) : undefined;
    },
    async joinActiveRun(interaction, group, seq, max) {
      const r = db
        .prepare(
          `UPDATE runs SET pending = json_insert(COALESCE(pending, json_array()), '$[#]', ?)
           WHERE id = (
             SELECT id FROM runs WHERE status IN ('running', 'awaiting_approval') AND mid_run = 1
               AND interaction = ? AND COALESCE(group_key, about) = ?
               AND json_array_length(COALESCE(inputs, json_array(trigger_seq))) + json_array_length(COALESCE(pending, json_array())) < ?
             ORDER BY created_at DESC, rowid DESC LIMIT 1)
           RETURNING *`,
        )
        .get(seq, interaction, group, max) as Row | undefined;
      return r ? toRun(r) : undefined;
    },
    async takePending(id, addToInputs) {
      // One synchronous read-then-write: nothing else runs on this connection in between.
      const r = db.prepare("SELECT inputs, trigger_seq, pending FROM runs WHERE id = ?").get(id) as Row | undefined;
      const pending = json<number[]>(r?.pending) ?? [];
      if (!pending.length) return [];
      const inputs = json<number[]>(r!.inputs) ?? [Number(r!.trigger_seq)];
      if (addToInputs) db.prepare("UPDATE runs SET inputs = ?, pending = NULL WHERE id = ?").run(JSON.stringify([...inputs, ...pending]), id);
      else db.prepare("UPDATE runs SET pending = NULL WHERE id = ?").run(id);
      return pending;
    },
    async touchRun(id) {
      db.prepare("UPDATE runs SET active_at = ? WHERE id = ?").run(new Date().toISOString(), id);
    },
    async inactiveRuns(statuses, before) {
      return (
        db
          .prepare(`SELECT * FROM runs WHERE status IN (${statusIn(statuses)}) AND COALESCE(active_at, created_at) < ?`)
          .all(...statuses, before) as Row[]
      ).map(toRun);
    },

    async addDetail(runId, entry) {
      db.prepare("INSERT INTO run_detail (run_id, entry) VALUES (?, ?)").run(runId, JSON.stringify(entry));
    },
    async detail(runId) {
      return (db.prepare("SELECT entry FROM run_detail WHERE run_id = ? ORDER BY id").all(runId) as Row[]).map(
        (r) => JSON.parse(String(r.entry)) as RunDetailEntry,
      );
    },
    async lastProgress(runId) {
      const r = db
        .prepare(`SELECT json_extract(entry, '$.message') AS message FROM run_detail WHERE run_id = ? AND json_extract(entry, '$.kind') = 'progress' ORDER BY id DESC LIMIT 1`)
        .get(runId) as Row | undefined;
      return str(r?.message);
    },

    async insertProposal(p) {
      db.prepare(
        `INSERT INTO proposals (id, run_id, tool, input, target, status, rationale, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(p.id, p.run, p.tool, JSON.stringify(p.input), p.target, p.status, p.rationale ?? null, p.createdAt);
    },
    async proposal(id) {
      const r = db.prepare("SELECT * FROM proposals WHERE id = ?").get(id) as Row | undefined;
      return r ? toProposal(r) : undefined;
    },
    async proposalsFor(target) {
      return (
        db.prepare("SELECT * FROM proposals WHERE target = ? ORDER BY created_at, rowid").all(target) as Row[]
      ).map(toProposal);
    },
    async approvedBefore(before) {
      return (
        db.prepare("SELECT * FROM proposals WHERE status = 'approved' AND COALESCE(updated_at, created_at) < ?").all(before) as Row[]
      ).map(toProposal);
    },
    async setProposalStatus(id, status, from, staleReason) {
      const guard = from ? `AND status IN (${statusIn(from)})` : "";
      const r = db
        .prepare(`UPDATE proposals SET status = ?, stale_reason = ?, updated_at = ? WHERE id = ? ${guard} RETURNING *`)
        .get(status, status === "stale" ? (staleReason ?? null) : null, new Date().toISOString(), id, ...(from ?? [])) as
        | Row
        | undefined;
      return r ? toProposal(r) : undefined;
    },

    async insertApproval(a) {
      db.prepare(
        `INSERT INTO approvals (id, run_id, question, options, target, source, status, answer, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        a.id,
        a.run,
        a.question,
        a.options ? JSON.stringify(a.options) : null,
        a.target,
        a.source,
        a.status,
        a.answer ? JSON.stringify(a.answer) : null,
        a.createdAt,
        a.expiresAt ?? null,
      );
    },
    async approval(id) {
      const r = db.prepare("SELECT * FROM approvals WHERE id = ?").get(id) as Row | undefined;
      return r ? toApproval(r) : undefined;
    },
    async approvalsFor(target) {
      return (db.prepare("SELECT * FROM approvals WHERE target = ? ORDER BY created_at, rowid").all(target) as Row[]).map(toApproval);
    },
    async approvalsOfRun(runId) {
      return (db.prepare("SELECT * FROM approvals WHERE run_id = ? ORDER BY created_at, rowid").all(runId) as Row[]).map(toApproval);
    },
    async settleApproval(id, status, answer) {
      const r = db
        .prepare("UPDATE approvals SET status = ?, answer = ? WHERE id = ? AND status = 'pending' RETURNING *")
        .get(status, answer ? JSON.stringify(answer) : null, id) as Row | undefined;
      return r ? toApproval(r) : undefined;
    },
    async dueApprovals(now) {
      return (
        db.prepare("SELECT * FROM approvals WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= ?").all(now) as Row[]
      ).map(toApproval);
    },
    async consumeApproval(approvalId, runId) {
      const r = db
        .prepare("UPDATE approvals SET consumed_by = ? WHERE id = ? AND consumed_by IS NULL RETURNING id")
        .get(runId, approvalId);
      return r !== undefined;
    },

    async idempotent(scope, key) {
      const r = db.prepare("SELECT result FROM idempotency WHERE scope = ? AND key = ?").get(scope, key) as
        | Row
        | undefined;
      return r ? JSON.parse(String(r.result)) : undefined;
    },
    async remember(scope, key, result) {
      db.prepare("INSERT OR IGNORE INTO idempotency (scope, key, result) VALUES (?, ?, ?)").run(
        scope,
        key,
        JSON.stringify(result),
      );
    },
    close() {
      if (db.isOpen) db.close();
    },
  };
}
