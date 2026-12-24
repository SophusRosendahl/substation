/**
 * Framework-agnostic browser client for Substation: live event streams for the
 * watched artifacts, plus cached proposals, runs, approval requests and tool
 * calls per artifact. React hooks in `./index` are thin wrappers over this.
 */
import {
  CONTRACT_VERSION,
  ENGINE_HEADER,
  isArtifactRef,
  type ApprovalRequest,
  type ArtifactRef,
  type ErrorBody,
  type EventInput,
  type LogEvent,
  type Principal,
  type Proposal,
  type ProposalStatus,
  type Run,
  type RunDetailEntry,
  type RunView,
  type StreamReady,
} from "@substation-ai/core";

type Listener = (event: LogEvent) => void;

/**
 * Cached data as the hooks return it. `loading` is true until the first load
 * settles. `error` is the last failed load (its message states the fix); `data`
 * then stays as last loaded.
 */
export interface Loadable<T> {
  data: T | undefined;
  loading: boolean;
  error: Error | undefined;
}

/** One call of a tool that acted on an artifact: a proposal, or a call the policy applied directly. */
export interface ToolCallView {
  /** The proposal id, or `<run>#<n>` for a call applied directly (`n`: its position in the run's detail). */
  id: string;
  run: string;
  tool: string;
  input: unknown;
  status: "executed" | ProposalStatus;
  /** For `executed` calls: the policy's reason for applying it directly, when it gave one. */
  reason?: string;
  output?: unknown;
  /** Set for proposals. A `stale` one has `staleReason`: why it could not be applied. */
  proposal?: Proposal;
}

/** A run and its detail, as `GET /runs/:runId` returns them. */
export interface RunWithDetail {
  run: RunView;
  detail: RunDetailEntry[];
}

export interface SubstationBrowserClientOptions {
  /** Engine mount path or URL. Default `/substation`. */
  baseUrl?: string;
  /** The person using the app; recorded on their changes, approvals, rejections and answers. */
  user: Principal;
  /**
   * Where changes wait until the engine has them, so a failed send is retried
   * (also after a reload). Default: the browser's localStorage, else memory.
   */
  storage?: Pick<Storage, "getItem" | "setItem">;
}

/** A change a person made in the app, for the event log. The engine wakes the agent from it. */
export interface PersonChange {
  /** The item that changed, e.g. `ticket:t_1`. */
  artifact: ArtifactRef;
  /** What happened to it, e.g. `commented`; with the artifact's type it is the trigger, `ticket.commented`. */
  change: string;
  /** Small scalars for triggers to filter on, e.g. `{ mentionsAgent: true }`. Never content. */
  meta?: Record<string, string | number | boolean>;
  /** Where the details are, e.g. the new comment's id. */
  ref?: string;
}

/** A change waiting in the outbox: its key makes every retry the same event. */
type Pending = EventInput & { idempotencyKey: string };

/** HTTP statuses where trying again cannot help: the change is dropped and the error says why. */
const permanent = (status: number | undefined) => status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
const RETRY_MAX_MS = 30_000;

function defaultStorage(): Pick<Storage, "getItem" | "setItem"> {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.getItem("substation:probe"); // throws where storage is blocked
      return localStorage;
    }
  } catch {
    // blocked (private mode, sandboxed frame): keep the outbox in memory
  }
  const memory = new Map<string, string>();
  return { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v) };
}

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** Servers refuse long request lines (e.g. HTTP 431), so targets that do not fit in one stream URL get another stream. */
const MAX_STREAM_URL = 6000;
const LOADING: Loadable<never> = Object.freeze({ data: undefined, loading: true, error: undefined });

interface Entry<T = unknown> {
  target: ArtifactRef;
  state: Loadable<T>;
  subs: Set<() => void>;
  /** Bumped on every load, so an older answer that arrives late cannot overwrite a newer one. */
  gen: number;
  load: () => Promise<T>;
  relevant: (event: LogEvent) => boolean;
  unwatch?: () => void;
}

/** One SSE connection for some of the watched targets, resuming from its own log position. */
interface Stream {
  targets: Set<ArtifactRef>;
  /** Targets added since the last `ready`: their caches reload once the stream is live, so nothing falls in between. */
  fresh: Set<ArtifactRef>;
  source?: EventSource;
  /** Log position delivered so far; undefined until the first `ready`. */
  seq?: number;
  retries: number;
  timer?: ReturnType<typeof setTimeout>;
}

function targetError(target: string): Error | undefined {
  if (isArtifactRef(target)) return undefined;
  return new Error(
    `substation: target must be an artifact reference "type:id" with no empty part or whitespace, e.g. "doc:contract"; got ${JSON.stringify(target)}. If the id is still loading, render the component once it is known.`,
  );
}

export class SubstationBrowserClient {
  readonly baseUrl: string;
  /** Who answers, approves and cancels from this browser. Set it when the person switches user. */
  user: Principal;
  private listeners = new Map<ArtifactRef, Set<Listener>>();
  private streams: Stream[] = [];
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private entries = new Map<string, Entry>();
  private closed = false;
  private storage: Pick<Storage, "getItem" | "setItem">;
  private sending = new Set<string>();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;
  private online = () => this.flush();

  constructor(options: SubstationBrowserClientOptions) {
    this.baseUrl = (options.baseUrl ?? "/substation").replace(/\/$/, "");
    this.user = options.user;
    this.storage = options.storage ?? defaultStorage();
    if (typeof addEventListener === "function") addEventListener("online", this.online);
    // Changes left from an earlier visit go out now.
    if (this.outbox().length) this.retryTimer = setTimeout(() => this.flush(), 0);
  }

  // --- people's changes -------------------------------------------------------

  /**
   * Records a change the person made, after the app saved it: the event log
   * then wakes the agent where an interaction's trigger matches. The change
   * waits in an outbox until the engine has it, and a failed send is retried
   * (on reconnect and after a reload) with the same key, so it is recorded
   * once. Resolves with the event, or `undefined` when it is queued for a
   * retry; rejects when the engine refuses it (the error states the fix).
   */
  async record(change: PersonChange): Promise<LogEvent | undefined> {
    const error = targetError(change.artifact) ?? (/^[a-z][a-z0-9_]*$/.test(change.change) ? undefined : new Error(`substation: change must be a snake_case word, e.g. "commented"; got ${JSON.stringify(change.change)}.`));
    if (error) throw error;
    const pending: Pending = { ...change, actor: this.user, idempotencyKey: newKey() };
    this.save([...this.outbox(), pending]);
    return this.send(pending);
  }

  /** Changes not yet recorded, oldest first. */
  pendingChanges(): readonly Pending[] {
    return this.outbox();
  }

  private outboxKey() {
    return `substation:outbox:${this.baseUrl}`;
  }

  /** Read fresh each time: other tabs of the app share the outbox. */
  private outbox(): Pending[] {
    try {
      const list = JSON.parse(this.storage.getItem(this.outboxKey()) ?? "[]") as unknown;
      return Array.isArray(list) ? (list as Pending[]) : [];
    } catch {
      return [];
    }
  }

  private save(list: Pending[]) {
    try {
      this.storage.setItem(this.outboxKey(), JSON.stringify(list));
    } catch {
      // storage full or blocked: the send in progress still goes out
    }
  }

  private drop(key: string) {
    this.save(this.outbox().filter((p) => p.idempotencyKey !== key));
  }

  private async send(pending: Pending): Promise<LogEvent | undefined> {
    if (this.sending.has(pending.idempotencyKey)) return undefined;
    this.sending.add(pending.idempotencyKey);
    try {
      const event = await this.request<LogEvent>("/events", pending);
      this.drop(pending.idempotencyKey);
      this.retries = 0;
      return event;
    } catch (err) {
      if (permanent((err as { status?: number }).status)) {
        this.drop(pending.idempotencyKey);
        throw err;
      }
      this.scheduleRetry();
      return undefined;
    } finally {
      this.sending.delete(pending.idempotencyKey);
    }
  }

  private scheduleRetry() {
    if (this.closed || this.retryTimer) return;
    const ms = Math.min(1000 * 2 ** this.retries++, RETRY_MAX_MS);
    this.retryTimer = setTimeout(() => this.flush(), ms);
  }

  /** Sends what waits in the outbox, in order; a refused change is dropped with its error logged. */
  private async flush() {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    if (this.closed) return;
    for (const pending of this.outbox()) {
      try {
        if ((await this.send(pending)) === undefined && this.retryTimer) return; // still failing: wait for the retry
      } catch (err) {
        console.error(`substation: the engine refused a recorded change (${pending.artifact} ${pending.change}): ${(err as Error).message}`);
      }
    }
  }

  // --- live events ----------------------------------------------------------

  /**
   * Calls `listener` for each log event about `target` (its own changes, and
   * runs and proposals acting on it). Throws if `target` is not an artifact
   * reference. Returns a function that stops watching.
   */
  watch(target: ArtifactRef, listener: Listener): () => void {
    const error = targetError(target);
    if (error) throw error;
    let set = this.listeners.get(target);
    if (!set) {
      this.listeners.set(target, (set = new Set()));
      this.scheduleSync();
    }
    const listeners = set;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size && this.listeners.get(target) === listeners) {
        this.listeners.delete(target);
        this.scheduleSync();
      }
    };
  }

  /** Closes the live streams and stops reconnecting, e.g. on app teardown or at the end of a test. */
  close() {
    this.closed = true;
    clearTimeout(this.syncTimer);
    clearTimeout(this.retryTimer);
    if (typeof removeEventListener === "function") removeEventListener("online", this.online);
    for (const s of this.streams) {
      clearTimeout(s.timer);
      s.source?.close();
    }
    this.streams = [];
  }

  private scheduleSync() {
    if (this.closed) return;
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => this.sync(), 10);
  }

  /** Puts each watched target on exactly one stream, and reopens only the streams whose targets changed. */
  private sync() {
    const unplaced = new Set(this.listeners.keys());
    const changed = new Set<Stream>();
    for (const s of this.streams) {
      for (const t of s.targets) {
        if (unplaced.delete(t)) continue;
        s.targets.delete(t);
        s.fresh.delete(t);
        changed.add(s);
      }
    }
    for (const t of unplaced) {
      let s = this.streams.find((s) => this.streamUrl([...s.targets, t]).length <= MAX_STREAM_URL);
      if (!s) this.streams.push((s = { targets: new Set(), fresh: new Set(), retries: 0 }));
      s.targets.add(t);
      s.fresh.add(t);
      changed.add(s);
    }
    for (const s of changed) this.open(s);
  }

  private streamUrl(targets: Iterable<ArtifactRef>, after?: number) {
    const qs = new URLSearchParams([...targets].map((t) => ["target", t]));
    if (after !== undefined) qs.set("after", String(after));
    return `${this.baseUrl}/events/stream?${qs}`;
  }

  private open(s: Stream) {
    clearTimeout(s.timer);
    s.source?.close();
    s.source = undefined;
    if (!s.targets.size || this.closed) {
      this.streams = this.streams.filter((x) => x !== s);
      return;
    }
    const source = new EventSource(this.streamUrl(s.targets, s.seq));
    source.onmessage = (msg) => {
      const event = JSON.parse(msg.data) as LogEvent;
      if (s.seq !== undefined && event.seq <= s.seq) return; // already delivered
      s.seq = event.seq;
      // Only this stream's targets: another stream delivers the event to its own.
      for (const key of new Set([event.artifact, event.meta?.target])) {
        if (s.targets.has(key as ArtifactRef)) this.listeners.get(key as ArtifactRef)?.forEach((l) => l(event));
      }
    };
    source.addEventListener("ready", (msg) => {
      const { seq } = JSON.parse((msg as MessageEvent).data) as StreamReady;
      // A live position behind ours means the log was reset (e.g. dev data wiped): reload everything.
      const reload = s.seq !== undefined && seq < s.seq ? s.targets : s.fresh;
      s.seq = seq;
      s.retries = 0;
      // Also retry caches on this stream whose last load failed (e.g. while the engine was down).
      for (const e of this.entries.values()) {
        if (e.subs.size && (reload.has(e.target) || (s.targets.has(e.target) && e.state.error))) this.refresh(e);
      }
      s.fresh = new Set();
    });
    source.onerror = () => {
      // The browser retries a dropped connection itself, resuming from the last id; it gives up (CLOSED) on a non-200 answer.
      if (source.readyState !== EventSource.CLOSED || s.source !== source || this.closed) return;
      if (!s.retries) {
        console.warn(
          `substation: the live event stream at ${this.baseUrl}/events/stream was refused; retrying with backoff (1 s to 30 s). Check that the app server is running and serves Substation at ${this.baseUrl}.`,
        );
      }
      s.timer = setTimeout(() => this.open(s), Math.min(30_000, 1000 * 2 ** s.retries++));
    };
    s.source = source;
  }

  // --- cached state ---------------------------------------------------------

  /**
   * Shares one cache per key: the first subscriber (again, after a remount)
   * loads fresh data and watches `target`; relevant events reload it.
   */
  private subscribe<T>(
    key: string,
    target: ArtifactRef,
    onChange: () => void,
    make: () => Pick<Entry<T>, "load" | "relevant">,
  ): () => void {
    let entry = this.entries.get(key) as Entry<T> | undefined;
    if (!entry) this.entries.set(key, (entry = { target, state: LOADING, subs: new Set(), gen: 0, ...make() }) as Entry);
    const e = entry;
    const bad = targetError(target);
    if (!e.subs.size) {
      if (bad) {
        // Only this cache fails; the shared stream never sees the bad target.
        console.error(bad);
        e.state = { data: undefined, loading: false, error: bad };
      } else {
        e.unwatch = this.watch(target, (event) => e.relevant(event) && this.refresh(e));
      }
    }
    if (!bad && (!e.subs.size || e.state.error)) this.refresh(e);
    e.subs.add(onChange);
    return () => {
      e.subs.delete(onChange);
      if (!e.subs.size) {
        e.unwatch?.();
        e.unwatch = undefined;
      }
    };
  }

  private refresh<T>(e: Entry<T>) {
    const gen = ++e.gen;
    e.load().then(
      (data) => gen === e.gen && this.set(e, { data, loading: false, error: undefined }),
      (error: Error) => gen === e.gen && this.set(e, { data: e.state.data, loading: false, error }),
    );
  }

  private set<T>(e: Entry<T>, state: Loadable<T>) {
    e.state = state;
    e.subs.forEach((s) => s());
  }

  private state<T>(key: string): Loadable<T> {
    return (this.entries.get(key)?.state ?? LOADING) as Loadable<T>;
  }

  proposals(target: ArtifactRef) {
    return this.state<Proposal[]>(`proposals ${target}`);
  }
  runs(target: ArtifactRef) {
    return this.state<RunView[]>(`runs ${target}`);
  }
  approvals(target: ArtifactRef) {
    return this.state<ApprovalRequest[]>(`approvals ${target}`);
  }
  toolCalls(tool: string, target: ArtifactRef) {
    return this.state<ToolCallView[]>(`tool ${tool} ${target}`);
  }
  run(runId: string) {
    return this.state<RunWithDetail>(`run ${runId}`);
  }

  subscribeProposals(target: ArtifactRef, onChange: () => void) {
    return this.subscribe(`proposals ${target}`, target, onChange, () => ({
      load: () => this.request<Proposal[]>(`/proposals?target=${encodeURIComponent(target)}`),
      relevant: (e) => e.artifact.startsWith("proposal:"),
    }));
  }

  subscribeRuns(target: ArtifactRef, onChange: () => void) {
    return this.subscribe(`runs ${target}`, target, onChange, () => ({
      load: () => this.request<RunView[]>(`/runs?target=${encodeURIComponent(target)}`),
      relevant: (e) => e.artifact.startsWith("run:"),
    }));
  }

  subscribeApprovals(target: ArtifactRef, onChange: () => void) {
    return this.subscribe(`approvals ${target}`, target, onChange, () => ({
      load: () => this.request<ApprovalRequest[]>(`/approvals?target=${encodeURIComponent(target)}`),
      relevant: (e) => e.artifact.startsWith("approval:"),
    }));
  }

  /**
   * One run with its detail: progress lines and every tool call with its
   * result, in order. Reloads on the run's own events (status, progress,
   * finish), so a call with no event of its own shows with the next one.
   */
  subscribeRun(runId: string, onChange: () => void) {
    return this.subscribe(`run ${runId}`, `run:${runId}` as ArtifactRef, onChange, () => ({
      load: () => this.request<RunWithDetail>(`/runs/${encodeURIComponent(runId)}`),
      relevant: () => true,
    }));
  }

  /**
   * Calls of one tool that acted on `target`: its proposals (loaded from the
   * engine), and calls applied directly that this client saw happen (read from
   * their runs' detail). Calls applied directly before the page loaded are not
   * listed; a remount keeps the ones already seen.
   */
  subscribeToolCalls(tool: string, target: ArtifactRef, onChange: () => void) {
    return this.subscribe(`tool ${tool} ${target}`, target, onChange, () => {
      // Runs seen applying the tool to `target`; kept with the cache, not the subscriber.
      const runs = new Set<string>();
      return {
        load: async (): Promise<ToolCallView[]> => {
          const [proposals, details] = await Promise.all([
            this.request<Proposal[]>(`/proposals?target=${encodeURIComponent(target)}`),
            Promise.all(
              [...runs].map(async (run) => {
                try {
                  return { run, detail: (await this.request<{ detail: RunDetailEntry[] }>(`/runs/${encodeURIComponent(run)}`)).detail };
                } catch (err) {
                  // The run is gone (e.g. the dev data was reset): forget it rather than fail the whole list.
                  if ((err as { status?: number }).status !== 404) throw err;
                  runs.delete(run);
                  return { run, detail: [] as RunDetailEntry[] };
                }
              }),
            ),
          ]);
          const executed = details.flatMap(({ run, detail }) =>
            detail.flatMap((d, i): ToolCallView[] =>
              d.kind === "tool_call" && d.tool === tool && d.result.status === "executed" && (d.target ?? target) === target
                ? [{ id: `${run}#${i}`, run, tool, input: d.input, status: "executed", output: d.result.output, reason: d.result.reason }]
                : [],
            ),
          );
          const proposed = proposals
            .filter((p) => p.tool === tool)
            .map((p): ToolCallView => ({ id: p.id, run: p.run, tool, input: p.input, status: p.status, proposal: p }));
          return [...executed, ...proposed];
        },
        relevant: (e) => {
          if (e.artifact === target && e.meta?.tool === tool && e.cause?.run) {
            // Only a direct execution (ref run:<id>); an approval's event refs its proposal.
            if (e.ref === `run:${e.cause.run}`) runs.add(e.cause.run);
            return true;
          }
          return e.artifact.startsWith("proposal:") && e.meta?.tool === tool;
        },
      };
    });
  }

  // --- commands -------------------------------------------------------------

  approve(proposalId: string) {
    return this.request<Proposal>(`/proposals/${encodeURIComponent(proposalId)}/approve`, { by: this.user });
  }

  reject(proposalId: string) {
    return this.request<Proposal>(`/proposals/${encodeURIComponent(proposalId)}/reject`, { by: this.user });
  }

  /** Answers an agent's question: `{ choice }` for a request with options, `{ text }` otherwise. */
  answer(approvalId: string, answer: { choice?: string; text?: string }) {
    return this.request<ApprovalRequest>(`/approvals/${encodeURIComponent(approvalId)}/answer`, { ...answer, by: this.user });
  }

  cancel(runId: string) {
    return this.request<Run>(`/runs/${encodeURIComponent(runId)}/cancel`, { by: this.user });
  }

  /** GET, or POST when there is a body. Errors carry the engine's message, which states the fix. */
  private async request<T>(path: string, body?: object): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let res: Response;
    try {
      res = await fetch(url, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    } catch (err) {
      throw new Error(`Cannot reach the Substation engine at ${url} (${(err as Error).message}). Is the app server running?`);
    }
    if (!res.headers.has(ENGINE_HEADER)) {
      // Only a non-error answer from something else means baseUrl is wrong.
      throw new Error(
        res.status >= 500
          ? `${url} answered HTTP ${res.status} before reaching the Substation engine: the app server (or a proxy in front of it) failed or is restarting. This retries on the next update.`
          : res.status === 401 || res.status === 403
            ? `${url} answered HTTP ${res.status}: an auth layer in front of the Substation engine refused the request.`
            : `${url} answered HTTP ${res.status} but is not the Substation engine. Set baseUrl to the path the app serves Substation at (default "/substation").`,
      );
    }
    if (res.headers.get(ENGINE_HEADER) !== CONTRACT_VERSION) {
      throw new Error(`The Substation engine speaks contract version ${res.headers.get(ENGINE_HEADER)}; @substation-ai/react speaks ${CONTRACT_VERSION}. Use the same Substation version for the engine and the UI.`);
    }
    const data = (await res.json().catch(() => undefined)) as unknown;
    if (!res.ok) {
      const error = new Error((data as ErrorBody | undefined)?.error ?? `The Substation engine answered HTTP ${res.status} for ${url}.`);
      throw Object.assign(error, { status: res.status });
    }
    return data as T;
  }
}
