/**
 * Hooks over AgentosBrowserClient: data for the agent's runs, proposals,
 * questions and tool calls, live. The components in `./components` use them.
 *
 * Every data hook also returns `loading` (true until the first load settles)
 * and `error` (the last failed load; its message states the fix). A target
 * that is not "type:id" fails only the hook that uses it.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ApprovalRequest, ArtifactRef, LogEvent, Proposal, RunDetailEntry, RunView } from "@agentos/core";
import { AgentosBrowserClient, type ToolCallView } from "./client.js";
import { runEffects, type RunEffect } from "./effects.js";


/** Where a link in a component points: an artifact, and the proposal there when it is about one. */
export interface NavigateTo {
  artifact: ArtifactRef;
  proposal?: string;
}

/** Words one of a run's effects in the app's terms, e.g. "2 edits to the contract". */
export type DescribeEffect = (effect: RunEffect) => ReactNode;

interface Options {
  client: AgentosBrowserClient;
  onNavigate?: (to: NavigateTo) => void;
  describeEffect?: DescribeEffect;
}

const Ctx = createContext<Options | null>(null);

/**
 * `onNavigate` makes the components' links work: it is called with where a
 * link points (a proposal, the artifact a change acted on), and the app scrolls
 * or routes there. Without it, the components show those places as plain text.
 * `describeEffect` words a run's effects wherever the components list them
 * (default: the tool and its target).
 */
export function AgentosProvider({ children, ...options }: Options & { children: ReactNode }) {
  const { client, onNavigate, describeEffect } = options;
  const value = useMemo(() => ({ client, onNavigate, describeEffect }), [client, onNavigate, describeEffect]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function useCtx() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("agentos hooks and components must be used inside <AgentosProvider client={new AgentosBrowserClient({ user })}>.");
  return ctx;
}

export function useAgentos(): AgentosBrowserClient {
  return useCtx().client;
}

/** The provider's `onNavigate`, or undefined when the app gave none. */
export function useNavigate(): ((to: NavigateTo) => void) | undefined {
  return useCtx().onNavigate;
}

/** The provider's `describeEffect`, or undefined when the app gave none. */
export function useDescribeEffect(): DescribeEffect | undefined {
  return useCtx().describeEffect;
}

const EMPTY: never[] = [];

/** Proposals acting on `target`, live. Includes every status; filter for "pending" to render suggestions. */
export function useProposals(target: ArtifactRef) {
  const client = useAgentos();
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
  const client = useAgentos();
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
  const client = useAgentos();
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
  const client = useAgentos();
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
  const client = useAgentos();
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
export function useAgentosEvents(target: ArtifactRef, onEvent: (event: LogEvent) => void): { error: Error | undefined } {
  const client = useAgentos();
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
