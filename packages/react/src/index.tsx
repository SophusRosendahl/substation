/**
 * Thin React hooks over AgentosBrowserClient. Rendering belongs to the app:
 * these hooks return data, and `useToolCall` calls your `render`.
 */
import { createContext, useCallback, useContext, useSyncExternalStore, type ReactNode } from "react";
import type { ApprovalRequest, ArtifactRef, LogEvent, Proposal, RunView } from "@agentos/core";
import { AgentosBrowserClient, type ToolCallView } from "./client.js";
import { useEffect, useMemo, useRef } from "react";

export { AgentosBrowserClient, type AgentosBrowserClientOptions, type ToolCallView } from "./client.js";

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
  const proposals = useSyncExternalStore(
    useCallback((cb) => client.subscribeProposals(target, cb), [client, target]),
    () => client.proposals(target) ?? (EMPTY as Proposal[]),
  );
  return {
    proposals,
    approve: (id: string) => client.approve(id),
    reject: (id: string, reason?: string) => client.reject(id, reason),
  };
}

/** The latest run about `target` (e.g. the comment that tagged the agent), live, with its progress line. */
export function useRunStatus(target: ArtifactRef): { run: RunView | undefined; runs: RunView[]; active: boolean } {
  const client = useAgentos();
  const runs = useSyncExternalStore(
    useCallback((cb) => client.subscribeRuns(target, cb), [client, target]),
    () => client.runs(target) ?? (EMPTY as RunView[]),
  );
  const run = runs[0];
  return { run, runs, active: run?.status === "queued" || run?.status === "running" || run?.status === "awaiting_approval" };
}

/**
 * The agent's open questions shown at `target`, live. `pending` is what to
 * render; `all` includes answered and expired ones. Rendering is the app's.
 */
export function useApprovals(target: ArtifactRef) {
  const client = useAgentos();
  const all = useSyncExternalStore(
    useCallback((cb) => client.subscribeApprovals(target, cb), [client, target]),
    () => client.approvals(target) ?? (EMPTY as ApprovalRequest[]),
  );
  const pending = useMemo(() => all.filter((a) => a.status === "pending"), [all]);
  return {
    pending,
    all,
    answer: (id: string, answer: { choice: string } | { text: string }) => client.answer(id, answer),
  };
}

/** Renders each call of tool `name` that acted on `target` (proposals and executed calls). */
export function useToolCall(name: string, options: { target: ArtifactRef; render: (call: ToolCallView) => ReactNode }): ReactNode[] {
  const client = useAgentos();
  const calls = useSyncExternalStore(
    useCallback((cb) => client.subscribeToolCalls(name, options.target, cb), [client, name, options.target]),
    () => client.toolCalls(`${name}@${options.target}`) ?? (EMPTY as ToolCallView[]),
  );
  return calls.map(options.render);
}

/** Calls `onEvent` for each log event about `target`, e.g. to refetch app data after the agent changed it. */
export function useAgentosEvents(target: ArtifactRef, onEvent: (event: LogEvent) => void) {
  const client = useAgentos();
  const ref = useRef(onEvent);
  ref.current = onEvent;
  useEffect(() => client.watch(target, (e) => ref.current(e)), [client, target]);
}
