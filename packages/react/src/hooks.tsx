/**
 * Hooks over SubstationBrowserClient: data for the agent's runs, proposals,
 * questions and tool calls, live. The components in `./components` use them.
 *
 * Every data hook also returns `loading` (true until the first load settles)
 * and `error` (the last failed load; its message states the fix). A target
 * that is not "type:id" fails only the hook that uses it.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { mentionsAgent, parseArtifact, type ApprovalRequest, type ArtifactRef, type LogEvent, type Proposal, type RunDetailEntry, type RunView } from "@substation-ai/core";
import { SubstationBrowserClient, type ToolCallView } from "./client.js";
import { runEffects } from "./effects.js";


/** Where a link in a component points: an artifact, and the proposal there when it is about one. */
export interface NavigateTo {
  artifact: ArtifactRef;
  proposal?: string;
}

interface Options {
  client: SubstationBrowserClient;
  onNavigate?: (to: NavigateTo) => void;
}

const Ctx = createContext<Options | null>(null);

/**
 * Brings what a link points to into view once it is on the page (a route
 * change renders it a moment later): the proposal (`data-substation-proposal`),
 * else the artifact (`data-substation-artifact`, which the app puts on its own
 * elements, e.g. a comment thread). It scrolls there, focuses it and sets
 * `data-substation-flash` for a moment.
 */
function reveal({ artifact, proposal }: NavigateTo, tries = 20) {
  if (typeof document === "undefined") return;
  const el = document.querySelector<HTMLElement>(
    proposal ? `[data-substation-proposal="${CSS.escape(proposal)}"]` : `[data-substation-artifact="${CSS.escape(artifact)}"]`,
  );
  if (!el) {
    if (tries) setTimeout(() => reveal({ artifact, ...(proposal ? { proposal } : {}) }, tries - 1), 100);
    return;
  }
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.focus({ preventScroll: true });
  el.removeAttribute("data-substation-flash");
  void el.offsetWidth; // restart the animation
  el.setAttribute("data-substation-flash", "");
  setTimeout(() => el.removeAttribute("data-substation-flash"), 1500);
}

/**
 * `onNavigate` makes the components' links work: it is called with where a
 * link points (a proposal, the artifact a change acted on), so the app can
 * route there; the connector then scrolls to it (see `reveal`). Without it,
 * the components show those places as plain text.
 *
 * An app with users needs it, to say who is using the page. Without a provider
 * the hooks and components connect to `/substation`, and the person is "You".
 */
export function SubstationProvider({ client, onNavigate, children }: Options & { children: ReactNode }) {
  const value = useMemo(
    () => ({ client, ...(onNavigate ? { onNavigate: (to: NavigateTo) => (onNavigate(to), reveal(to)) } : {}) }),
    [client, onNavigate],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Without a provider: one client for the page, on the default path, for an app that does not know its users yet. */
let unnamed: Options | undefined;

function useCtx(): Options {
  return useContext(Ctx) ?? (unnamed ??= { client: new SubstationBrowserClient({ user: { kind: "human", id: "you", name: "You" } }) });
}

export function useSubstation(): SubstationBrowserClient {
  return useCtx().client;
}

/** The provider's `onNavigate`, or undefined when the app gave none. */
export function useNavigate(): ((to: NavigateTo) => void) | undefined {
  return useCtx().onNavigate;
}

const EMPTY: never[] = [];

/** Proposals acting on `target`, live. Includes every status; filter for "pending" to render suggestions. */
export function useProposals(target: ArtifactRef) {
  const client = useSubstation();
  const { data, loading, error } = useSyncExternalStore(
    useCallback((cb: () => void) => client.subscribeProposals(target, cb), [client, target]),
    () => client.proposals(target),
    () => client.proposals(target), // also when rendering on the server
  );
  return {
    proposals: data ?? (EMPTY as Proposal[]),
    loading,
    error,
    approve: (id: string) => client.approve(id),
    reject: (id: string) => client.reject(id),
  };
}

/** The latest run about `target` (e.g. the comment that tagged the agent), live, with its progress line. */
export function useRunStatus(target: ArtifactRef) {
  const client = useSubstation();
  const { data, loading, error } = useSyncExternalStore(
    useCallback((cb: () => void) => client.subscribeRuns(target, cb), [client, target]),
    () => client.runs(target),
    () => client.runs(target), // also when rendering on the server
  );
  const runs = data ?? (EMPTY as RunView[]);
  const run: RunView | undefined = runs[0];
  const active = run?.status === "queued" || run?.status === "running" || run?.status === "awaiting_approval";
  return { run, runs, active, loading, error };
}

/**
 * One run, live, with its detail: progress lines and each tool call with its
 * input and result (executed, proposed, denied or error), in order. For a
 * "what did the agent do" view. Pass the id from `useRunStatus`; `undefined`
 * loads nothing.
 */
export function useRun(runId: string | undefined) {
  const client = useSubstation();
  const { data, loading, error } = useSyncExternalStore(
    useCallback((cb: () => void) => (runId ? client.subscribeRun(runId, cb) : () => {}), [client, runId]),
    () => (runId ? client.run(runId) : IDLE),
    () => (runId ? client.run(runId) : IDLE), // also when rendering on the server
  );
  return { run: data?.run, detail: data?.detail ?? (EMPTY as RunDetailEntry[]), loading, error };
}

const IDLE = Object.freeze({ data: undefined, loading: false, error: undefined });

/** A run's effects, live: each change it applied, proposed or was refused, with its target (see `runEffects`). */
export function useRunEffects(runId: string | undefined) {
  const { run, detail, loading, error } = useRun(runId);
  const effects = useMemo(() => (runId ? runEffects(runId, detail) : []), [runId, detail]);
  return { run, effects, loading, error };
}

/**
 * The agent's open questions shown at `target`, live. `pending` is what to
 * render; `all` includes answered and expired ones. Rendering is the app's.
 */
export function useApprovals(target: ArtifactRef) {
  const client = useSubstation();
  const { data, loading, error } = useSyncExternalStore(
    useCallback((cb: () => void) => client.subscribeApprovals(target, cb), [client, target]),
    () => client.approvals(target),
    () => client.approvals(target), // also when rendering on the server
  );
  const all = data ?? (EMPTY as ApprovalRequest[]);
  const pending = useMemo(() => all.filter((a) => a.status === "pending"), [all]);
  return {
    pending,
    all,
    loading,
    error,
    answer: (id: string, answer: { choice: string } | { text: string }) => client.answer(id, answer),
  };
}

/**
 * Each call of tool `name` that acted on `target`, live: its proposals, and
 * calls the policy applied directly that this page saw happen (not those from
 * before the page loaded).
 */
export function useToolCalls(name: string, target: ArtifactRef) {
  const client = useSubstation();
  const { data, loading, error } = useSyncExternalStore(
    useCallback((cb: () => void) => client.subscribeToolCalls(name, target, cb), [client, name, target]),
    () => client.toolCalls(name, target),
    () => client.toolCalls(name, target), // also when rendering on the server
  );
  return { calls: data ?? (EMPTY as ToolCallView[]), loading, error };
}

/** `useToolCalls`, rendered: calls your `render` for each call. Key the rendered elements by `call.id`. */
export function useToolCall(name: string, options: { target: ArtifactRef; render: (call: ToolCallView) => ReactNode }) {
  const { calls, loading, error } = useToolCalls(name, options.target);
  return { rendered: calls.map(options.render), loading, error };
}

/** Calls `onEvent` for each log event about `target`, e.g. to refetch app data after the agent changed it. */
export function useSubstationEvents(target: ArtifactRef, onEvent: (event: LogEvent) => void): { error: Error | undefined } {
  const client = useSubstation();
  const ref = useRef(onEvent);
  ref.current = onEvent;
  const [error, setError] = useState<Error>();
  useEffect(() => {
    try {
      const unwatch = client.watch(target, (e) => ref.current(e));
      setError(undefined);
      return unwatch;
    } catch (err) {
      // A bad target fails only this hook.
      console.error(err);
      setError(err as Error);
      return undefined;
    }
  }, [client, target]);
  return { error };
}

/** The app's save functions for an item's changes, by change name: `{ commented: (body) => api.comment(id, body) }`. */
export type Changes = Record<string, (...args: any[]) => unknown>;

/** What `useAgentic` returns: each save, now recorded, and the agent's activity on the item. */
export type Agentic<C extends Changes> = {
  [K in keyof C]: (...args: Parameters<C[K]>) => Promise<Awaited<ReturnType<C[K]>>>;
} & {
  /** The latest run about the item, with its progress line; `active` while the agent works. */
  run: RunView | undefined;
  active: boolean;
  /** The agent's changes waiting for a person's approval. */
  suggestions: Proposal[];
  /** The agent's open questions. */
  questions: ApprovalRequest[];
  /** The last failed load or refused record; its message states the fix. */
  error: Error | undefined;
};

const RESERVED = new Set(["run", "active", "suggestions", "questions", "error"]);
/** The engine's own events: a run, proposal or approval moving on is not a change to the item. */
const ENGINE_TYPES = new Set(["run", "proposal", "approval"]);

/** True when a string argument (or a string field of an object argument) tags @agent. */
function tagsAgent(args: unknown[]): boolean {
  return args.some((arg) =>
    typeof arg === "string" ? mentionsAgent(arg) : !!arg && typeof arg === "object" && Object.values(arg).some((v) => typeof v === "string" && mentionsAgent(v)),
  );
}

/**
 * Connects one item of the app to Substation. Pass the item's artifact ref and
 * the app's own save functions, by change name; call the returned ones
 * instead. Each saves as before, then records the change in the event log
 * (`ticket:t_1` + `commented` is the trigger `ticket.commented`), with
 * `meta.mentionsAgent` when a text argument tags @agent and `ref` from the
 * result's `id`. Recording happens in the browser, after the save succeeded;
 * see `SubstationBrowserClient.record` for retries.
 *
 *   const agent = useAgentic(`ticket:${id}`, { commented: (body: string) => api.comment(id, body) }, { onChange: refetch });
 *   <TicketView ticket={ticket} onComment={agent.commented} status={agent.run?.progress} />
 *
 * `onChange` is called when anyone changes the item, the agent included (e.g.
 * to refetch it). Change names are snake_case words.
 */
export function useAgentic<C extends Changes>(artifact: ArtifactRef, changes: C = {} as C, options: { onChange?: (event: LogEvent) => void } = {}): Agentic<C> {
  const client = useSubstation();
  const latest = useRef(changes);
  latest.current = changes;
  const onChange = useRef(options.onChange);
  onChange.current = options.onChange;
  const [recordError, setRecordError] = useState<Error>();

  const names = Object.keys(changes);
  for (const name of names) {
    if (RESERVED.has(name)) throw new Error(`substation: useAgentic change "${name}" clashes with a field it returns (${[...RESERVED].join(", ")}). Name the change for what happened, e.g. "commented".`);
  }
  const key = names.join(",");
  const saves = useMemo(
    () =>
      Object.fromEntries(
        key
          .split(",")
          .filter(Boolean)
          .map((name) => [
            name,
            async (...args: unknown[]) => {
              const result = await latest.current[name]!(...args);
              const id = result && typeof result === "object" ? (result as { id?: unknown }).id : undefined;
              client
                .record({ artifact, change: name, ...(tagsAgent(args) ? { meta: { mentionsAgent: true } } : {}), ...(typeof id === "string" ? { ref: id } : {}) })
                .then(() => setRecordError(undefined), (err: Error) => (console.error(err), setRecordError(err)));
              return result;
            },
          ]),
      ),
    [client, artifact, key],
  );

  const { error: watchError } = useSubstationEvents(artifact, (event) => {
    if (onChange.current && !ENGINE_TYPES.has(parseArtifact(event.artifact).type)) onChange.current(event);
  });
  const { run, active, error: runError } = useRunStatus(artifact);
  const { proposals, error: proposalError } = useProposals(artifact);
  const { pending: questions, error: questionError } = useApprovals(artifact);
  const suggestions = useMemo(() => proposals.filter((p) => p.status === "pending"), [proposals]);
  return {
    ...(saves as unknown as Agentic<C>),
    run,
    active,
    suggestions,
    questions,
    error: recordError ?? watchError ?? runError ?? proposalError ?? questionError,
  } as Agentic<C>;
}
