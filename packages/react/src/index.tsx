/**
 * Thin React hooks over AgentosBrowserClient. Rendering belongs to the app:
 * these hooks return data, and `useToolCall` calls your `render`.
 *
 * Every data hook also returns `loading` (true until the first load settles)
 * and `error` (the last failed load; its message states the fix). A target
 * that is not "type:id" fails only the hook that uses it.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ApprovalRequest, ArtifactRef, LogEvent, Proposal, RunDetailEntry, RunView } from "@agentos/core";
import { AgentosBrowserClient, type ToolCallView } from "./client.js";

export { AgentosBrowserClient, type AgentosBrowserClientOptions, type Loadable, type RunWithDetail, type ToolCallView } from "./client.js";

const Ctx = createContext<AgentosBrowserClient | null>(null);

export function AgentosProvider({ client, children }: { client: AgentosBrowserClient; children: ReactNode }) {
  return <Ctx.Provider value={client}>{children}</Ctx.Provider>;
}

export function useAgentos(): AgentosBrowserClient {
  const client = useContext(Ctx);
  if (!client) throw new Error("useAgentos must be used inside <AgentosProvider client={new AgentosBrowserClient({ user })}>.");
  return client;
}

const EMPTY: never[] = [];

/** Proposals acting on `target`, live. Includes every status; filter for "pending" to render suggestions. */
export function useProposals(target: ArtifactRef) {
  const client = useAgentos();
  const { data, loading, error } = useSyncExternalStore(
    useCallback((cb: () => void) => client.subscribeProposals(target, cb), [client, target]),
    () => client.proposals(target),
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
  );
  return { run: data?.run, detail: data?.detail ?? (EMPTY as RunDetailEntry[]), loading, error };
}

const IDLE = Object.freeze({ data: undefined, loading: false, error: undefined });

/**
 * The agent's open questions shown at `target`, live. `pending` is what to
 * render; `all` includes answered and expired ones. Rendering is the app's.
 */
export function useApprovals(target: ArtifactRef) {
  const client = useAgentos();
  const { data, loading, error } = useSyncExternalStore(
    useCallback((cb: () => void) => client.subscribeApprovals(target, cb), [client, target]),
    () => client.approvals(target),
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
 * Renders each call of tool `name` that acted on `target`: its proposals, and
 * calls the policy applied directly that this page saw happen (not those from
 * before the page loaded). Key the rendered elements by `call.id`.
 */
export function useToolCall(name: string, options: { target: ArtifactRef; render: (call: ToolCallView) => ReactNode }) {
  const client = useAgentos();
  const { data, loading, error } = useSyncExternalStore(
    useCallback((cb: () => void) => client.subscribeToolCalls(name, options.target, cb), [client, name, options.target]),
    () => client.toolCalls(name, options.target),
  );
  return { rendered: (data ?? (EMPTY as ToolCallView[])).map(options.render), loading, error };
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
