/**
 * What the agent did in one run: each progress line and tool call in order,
 * with the policy's outcome. Built on `useRun`; the rendering is the app's.
 */
import type { RunDetailEntry, ToolResult } from "@agentos/core";
import { useRun } from "@agentos/react";
import { Badge } from "@/components/ui/badge";

const OUTCOME: Record<ToolResult["status"], { label: string; variant: "success" | "warning" | "destructive" | "secondary" }> = {
  executed: { label: "applied", variant: "success" },
  proposed: { label: "proposal", variant: "warning" },
  denied: { label: "denied", variant: "destructive" },
  error: { label: "error", variant: "destructive" },
};

const READ = { label: "read", variant: "secondary" as const };

/** A short, readable version of a tool's input: string fields first, then the rest as compact JSON. */
function summarize(input: unknown): string {
  if (!input || typeof input !== "object") return input === undefined ? "" : JSON.stringify(input);
  const parts = Object.entries(input as Record<string, unknown>).map(([k, v]) =>
    typeof v === "string" ? `${k}: “${v}”` : Array.isArray(v) ? `${k}: ${v.length} item${v.length === 1 ? "" : "s"}` : `${k}: ${JSON.stringify(v)}`,
  );
  const text = parts.join(" · ");
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

/** Why the engine answered as it did: the policy's reason, or the error the agent saw. */
function why(result: ToolResult): string | undefined {
  return result.status === "error" ? result.message : result.reason;
}

const seconds = (from: string, to: string) => `+${((Date.parse(to) - Date.parse(from)) / 1000).toFixed(1)}s`;

function Step({ entry, start }: { entry: RunDetailEntry; start: string }) {
  if (entry.kind === "progress") {
    return (
      <li className="relative pl-4" data-kind="progress">
        <span className="absolute left-[-3px] top-1.5 size-1.5 rounded-full bg-muted-foreground/50" />
        <span className="text-muted-foreground">{entry.message}</span>
        <span className="ml-1.5 tabular-nums text-muted-foreground/70">{seconds(start, entry.ts)}</span>
      </li>
    );
  }
  if (entry.kind === "prompt") {
    return (
      <li className="relative pl-4" data-kind="prompt">
        <span className="absolute left-[-3px] top-1.5 size-1.5 rounded-full bg-muted-foreground/50" />
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            Prompt sent to the agent · {entry.tools.length} tools{entry.cuts?.length ? ` · ${entry.cuts.map((c) => c.section).join(", ")} cut to budget` : ""}
          </summary>
          <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-background p-2 font-mono text-[10px] wrap-anywhere">{`${entry.user}\n\n--- system ---\n${entry.system}`}</pre>
        </details>
      </li>
    );
  }
  const outcome = entry.readOnly && entry.result.status === "executed" ? READ : OUTCOME[entry.result.status];
  const reason = why(entry.result);
  const finish = entry.tool === "finish";
  return (
    <li className="relative pl-4" data-kind="tool_call" data-tool={entry.tool} data-status={entry.result.status}>
      <span className={`absolute left-[-4px] top-1 size-2 rounded-full ${finish ? "bg-foreground" : "bg-primary"}`} />
      <div className="flex flex-wrap items-center gap-1.5">
        <code className="font-mono font-medium">{entry.tool}</code>
        {!finish && <Badge variant={outcome.variant} className="px-1.5 py-0 text-[10px]">{outcome.label}</Badge>}
        <span className="tabular-nums text-muted-foreground/70">{seconds(start, entry.ts)}</span>
      </div>
      <p className="mt-0.5 text-muted-foreground wrap-anywhere">{summarize(entry.input)}</p>
      {reason && <p className="mt-0.5 wrap-anywhere text-foreground/80">→ {reason}</p>}
    </li>
  );
}

export function RunTimeline({ runId }: { runId: string }) {
  const { run, detail, loading, error } = useRun(runId);
  if (error) return <p className="mt-2 text-xs text-red-700 wrap-anywhere" role="alert">The run could not be loaded: {error.message}</p>;
  if (loading && !run) return <p className="mt-2 text-xs text-muted-foreground">Loading steps…</p>;
  if (!run) return null;
  return (
    <div className="mt-2 rounded-md border border-border bg-muted/40 p-2.5 text-xs" data-testid="run-timeline">
      <div className="mb-2 flex flex-wrap items-center gap-x-1.5 text-muted-foreground">
        <code className="font-mono">{run.interaction}</code>
        <span>·</span>
        <span>{run.harness ?? "not claimed yet"}</span>
        <span>·</span>
        <code className="font-mono">{run.id}</code>
        {run.continues && <span>· continues <code className="font-mono">{run.continues.run}</code></span>}
      </div>
      {detail.length === 0 ? (
        <p className="text-muted-foreground">No steps yet.</p>
      ) : (
        <ol className="ml-1 space-y-2 border-l border-border">
          {detail.map((entry, i) => (
            <Step key={i} entry={entry} start={run.createdAt} />
          ))}
        </ol>
      )}
    </div>
  );
}
