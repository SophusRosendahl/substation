/**
 * Fields an agent fills, live: each with its value and where the agent found
 * it. While the agent works on `about`, fields it has not set yet shimmer and
 * the one it set last is marked; a field it set to null reads "Missing".
 */
import type { ArtifactRef } from "@substation-ai/core";
import { useRun, useRunStatus } from "./hooks.js";

/** A field as the app stores it: `set` is false until the agent has filled it (a null `value` it set means "not in the request"). */
export interface AgentField { name: string; label: string; value: string | null; source?: string; set: boolean }

export function AgentFields({ about, fields, tool = "set_field", className }: { about: ArtifactRef; fields: AgentField[]; tool?: string; className?: string }) {
  const { run, active } = useRunStatus(about);
  const { detail } = useRun(active ? run?.id : undefined);
  const last = [...detail].reverse().find((d) => d.kind === "tool_call" && d.tool === tool && d.result.status === "executed");
  const recent = last?.kind === "tool_call" ? (last.input as { field?: string }).field : undefined;
  return (
    <dl data-substation="agent-fields" data-working={active || undefined} className={className}>
      {fields.map((f) => {
        const state = !f.set ? (active ? "pending" : "empty") : f.value === null ? "missing" : f.name === recent ? "recent" : "filled";
        return (
          <div key={f.name} data-substation="agent-field" data-state={state}>
            <dt>{f.label}</dt>
            <dd>{state === "pending" ? <span data-substation="skeleton" aria-label="The agent is filling this" /> : f.set ? (f.value ?? "Missing") : "The agent fills this"}</dd>
            {f.set && f.source && <dd data-substation="field-source">{f.source}</dd>}
          </div>
        );
      })}
    </dl>
  );
}
