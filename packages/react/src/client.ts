/**
 * Framework-agnostic browser client for agentos: one shared SSE connection for
 * every watched artifact, plus cached proposals and run state per artifact.
 * React hooks in `./index` are thin wrappers over this.
 */
import type { ApprovalRequest, ArtifactRef, LogEvent, Principal, Proposal, RunDetailEntry, RunView } from "@agentos/core";

type Listener = (event: LogEvent) => void;

interface Cache<T> {
  data: T | undefined;
  subs: Set<() => void>;
  loading?: Promise<void>;
}

export interface ToolCallView {
  run: string;
  tool: string;
  input: unknown;
  status: "executed" | "pending" | "applied" | "rejected" | "stale" | "approved";
  proposal?: Proposal;
  output?: unknown;
}

export interface AgentosBrowserClientOptions {
  /** Engine mount path or URL. Default `/agentos`. */
  baseUrl?: string;
  /** The person using the app; recorded on approvals and rejections. */
  user: Principal;
}

export class AgentosBrowserClient {
  readonly baseUrl: string;
  readonly user: Principal;
  private listeners = new Map<string, Set<Listener>>();
  private source: EventSource | undefined;
  /** Log position we have seen up to; undefined until the first stream says `ready`. */
  private lastSeq: number | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private proposalCache = new Map<string, Cache<Proposal[]>>();
  private runCache = new Map<string, Cache<RunView[]>>();
  private toolCache = new Map<string, Cache<ToolCallView[]>>();
  private approvalCache = new Map<string, Cache<ApprovalRequest[]>>();

  constructor(options: AgentosBrowserClientOptions) {
    this.baseUrl = (options.baseUrl ?? "/agentos").replace(/\/$/, "");
    this.user = options.user;
  }

  // --- live events ----------------------------------------------------------

  /** Calls `listener` for each log event about `target` (its own changes, and runs and proposals acting on it). */
  watch(target: ArtifactRef, listener: Listener): () => void {
    let set = this.listeners.get(target);
    const isNew = !set;
    if (!set) this.listeners.set(target, (set = new Set()));
    set.add(listener);
    if (isNew) this.reconnect();
    return () => {
      set!.delete(listener);
      if (set!.size === 0) {
        this.listeners.delete(target);
        this.reconnect();
      }
    };
  }

  private reconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), 10);
  }

  private connect() {
    this.source?.close();
    this.source = undefined;
    const targets = [...this.listeners.keys()];
    if (!targets.length) return;
    const qs = new URLSearchParams(targets.map((t) => ["target", t]));
    if (this.lastSeq !== undefined) qs.set("after", String(this.lastSeq));
    const source = new EventSource(`${this.baseUrl}/events/stream?${qs}`);
    source.onmessage = (msg) => {
      const event = JSON.parse(msg.data) as LogEvent;
      this.lastSeq = Math.max(this.lastSeq ?? 0, event.seq);
      const keys = new Set([event.artifact, typeof event.meta?.target === "string" ? event.meta.target : ""]);
      for (const key of keys) this.listeners.get(key)?.forEach((l) => l(event));
    };
    source.addEventListener("ready", (msg) => {
      if (this.lastSeq !== undefined) return;
      // First connection: anything that happened between loading state and connecting is missed, so reload.
      this.lastSeq = (JSON.parse((msg as MessageEvent).data) as { seq: number }).seq;
      this.reloadAll();
    });
    this.source = source;
  }

  private reloaders = new Set<() => void>();
  private reloadAll() {
    this.reloaders.forEach((r) => r());
  }

  // --- cached state ---------------------------------------------------------

  /** Caches `load()` under `key`, reloading it on relevant events about `target`. */
  private subscribeCache<T>(
    caches: Map<string, Cache<T>>,
    key: string,
    target: ArtifactRef,
    load: () => Promise<T>,
    relevant: (e: LogEvent) => boolean,
    onChange: () => void,
  ): () => void {
    let cache = caches.get(key);
    if (!cache) caches.set(key, (cache = { data: undefined, subs: new Set() }));
    const c = cache;
    const refresh = () => {
      c.loading = load()
        .then((data) => {
          c.data = data;
          c.subs.forEach((s) => s());
        })
        .catch(() => undefined);
    };
    c.subs.add(onChange);
    if (!c.data && !c.loading) refresh();
    this.reloaders.add(refresh);
    const stop = this.watch(target, (e) => relevant(e) && refresh());
    return () => {
      c.subs.delete(onChange);
      this.reloaders.delete(refresh);
      stop();
    };
  }

  proposals = (target: ArtifactRef) => this.proposalCache.get(target)?.data;
  runs = (target: ArtifactRef) => this.runCache.get(target)?.data;
  toolCalls = (key: string) => this.toolCache.get(key)?.data;
  approvals = (target: ArtifactRef) => this.approvalCache.get(target)?.data;

  subscribeApprovals(target: ArtifactRef, onChange: () => void) {
    return this.subscribeCache(
      this.approvalCache,
      target,
      target,
      () => this.get<ApprovalRequest[]>(`/approvals?target=${encodeURIComponent(target)}`),
      (e) => e.artifact.startsWith("approval:"),
      onChange,
    );
  }

  subscribeProposals(target: ArtifactRef, onChange: () => void) {
    return this.subscribeCache(
      this.proposalCache,
      target,
      target,
      () => this.get<Proposal[]>(`/proposals?target=${encodeURIComponent(target)}`),
      (e) => e.artifact.startsWith("proposal:"),
      onChange,
    );
  }

  subscribeRuns(target: ArtifactRef, onChange: () => void) {
    return this.subscribeCache(
      this.runCache,
      target,
      target,
      () => this.get<RunView[]>(`/runs?target=${encodeURIComponent(target)}`),
      (e) => e.artifact.startsWith("run:"),
      onChange,
    );
  }

  /**
   * Calls of one tool that acted on `target`: proposals (also on load) and
   * executed calls seen live (read from the run's detail).
   */
  subscribeToolCalls(tool: string, target: ArtifactRef, onChange: () => void) {
    const runs = new Set<string>();
    const load = async (): Promise<ToolCallView[]> => {
      const proposals = (await this.get<Proposal[]>(`/proposals?target=${encodeURIComponent(target)}`)).filter((p) => p.action === tool);
      const executed: ToolCallView[] = [];
      for (const run of runs) {
        const { detail } = await this.get<{ detail: RunDetailEntry[] }>(`/runs/${encodeURIComponent(run)}`);
        for (const d of detail) {
          if (d.kind === "tool_call" && d.tool === tool && d.result.status === "executed") {
            executed.push({ run, tool, input: d.input, status: "executed", output: d.result.output });
          }
        }
      }
      return [...executed, ...proposals.map((p): ToolCallView => ({ run: p.run, tool, input: p.input, status: p.status, proposal: p }))];
    };
    const relevant = (e: LogEvent) => {
      if (e.artifact === target && e.meta?.tool === tool && e.cause?.run) {
        runs.add(e.cause.run);
        return true;
      }
      return e.artifact.startsWith("proposal:") && e.meta?.action === tool;
    };
    return this.subscribeCache(this.toolCache, `${tool}@${target}`, target, load, relevant, onChange);
  }

  // --- commands -------------------------------------------------------------

  approve(proposalId: string) {
    return this.post<Proposal>(`/proposals/${encodeURIComponent(proposalId)}/approve`, { by: this.user });
  }

  reject(proposalId: string, reason?: string) {
    return this.post<Proposal>(`/proposals/${encodeURIComponent(proposalId)}/reject`, { by: this.user, reason });
  }

  /** Answers an agent's question: `{ choice }` for a request with options, `{ text }` otherwise. */
  answer(approvalId: string, answer: { choice?: string; text?: string }) {
    return this.post<ApprovalRequest>(`/approvals/${encodeURIComponent(approvalId)}/answer`, { ...answer, by: this.user });
  }

  cancel(runId: string) {
    return this.post<RunView>(`/runs/${encodeURIComponent(runId)}/cancel`, { by: this.user });
  }

  private async get<T>(path: string): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`);
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
    return res.json() as Promise<T>;
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as { error?: string }).error ?? res.statusText);
    return data as T;
  }
}
