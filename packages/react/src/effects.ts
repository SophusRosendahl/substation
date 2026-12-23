/**
 * A run's effects: what it changed or tried to change, read from the run's
 * detail. The agent's report is its own account; this is the engine's record.
 */
import type { ArtifactRef, RunDetailEntry } from "@substation/core";

/** Tools every run gets from the engine. They change no artifact, so they are not effects. */
const BUILT_IN = new Set(["finish", "report_progress", "request_approval"]);

export interface RunEffect {
  /** `<runId>#<n>`, `n` being the call's position in the run's detail. */
  id: string;
  tool: string;
  input: unknown;
  /** How it reads to people: the action's `label`, else the tool and its target. */
  label: string;
  /** The artifact the call acted on. */
  target?: ArtifactRef;
  /** `applied`: the policy let it through. `proposed`: a person decides (see `proposal`). `refused`: the policy denied it. */
  outcome: "applied" | "proposed" | "refused";
  /** The proposal id, for `proposed`. Its current status comes from `useProposals(target)`. */
  proposal?: string;
  /** The policy's reason, when it gave one. */
  reason?: string;
}

/** The effects in a run's detail, in order: calls of the app's actions that changed, or tried to change, an artifact. Reads and errors are left out. */
export function runEffects(runId: string, detail: readonly RunDetailEntry[]): RunEffect[] {
  const effects: RunEffect[] = [];
  detail.forEach((entry, n) => {
    if (entry.kind !== "tool_call" || entry.readOnly || BUILT_IN.has(entry.tool)) return;
    const { result } = entry;
    if (result.status === "error") return;
    const effect: RunEffect = {
      id: `${runId}#${n}`,
      tool: entry.tool,
      input: entry.input,
      label: entry.label ?? `${entry.tool}${entry.target ? ` on ${entry.target}` : ""}`,
      outcome: result.status === "executed" ? "applied" : result.status === "proposed" ? "proposed" : "refused",
    };
    if (entry.target) effect.target = entry.target;
    if (result.status === "proposed") effect.proposal = result.proposalId;
    if (result.reason) effect.reason = result.reason;
    effects.push(effect);
  });
  return effects;
}
