/**
 * Components for the agent's work, built on the hooks. Headless by default:
 * plain markup with `data-substation` attributes, styled by `@substation-ai/react/styles.css`
 * (CSS variables) or by the app's own CSS. Each takes `className` on its root.
 * The change itself (a text diff, a cell) is the app's to render.
 */
import { useRef, useState, type ReactNode } from "react";
import type { ApprovalRequest, ArtifactRef, Proposal, RunDetailEntry, RunStatus, ToolResult } from "@substation-ai/core";
import type { ToolCallView } from "./client.js";
import type { RunEffect } from "./effects.js";
import { useSubstation, useApprovals, useNavigate, useProposals, useRun, useRunEffects, useRunStatus, useToolCalls } from "./hooks.js";
import { submitOnModEnter } from "./mention.js";

type Tone = "info" | "success" | "warning" | "danger" | "neutral";

function Problem({ what, error }: { what: string; error: Error }) {
  return (
    <p data-substation="error" role="alert">
      {what} could not be loaded: {error.message}
    </p>
  );
}

function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span data-substation="badge" data-tone={tone}>
      {children}
    </span>
  );
}

/** A link to a place in the app, through the provider's `onNavigate`; plain text without one. */
function Place({ artifact, proposal, children }: { artifact: ArtifactRef; proposal?: string; children: ReactNode }) {
  const navigate = useNavigate();
  if (!navigate) return <span data-substation="place">{children}</span>;
  return (
    <button type="button" data-substation="link" onClick={() => navigate(proposal ? { artifact, proposal } : { artifact })}>
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// AgentStatus
// ---------------------------------------------------------------------------

const ENDED: Partial<Record<RunStatus, { label: string; tone: Tone }>> = {
  done: { label: "done", tone: "success" },
  needs_input: { label: "needs input", tone: "warning" },
  failed: { label: "failed", tone: "danger" },
  cancelled: { label: "cancelled", tone: "neutral" },
};

/**
 * The agent's work on `about` (e.g. the comment that tagged it): its questions
 * there, then its latest run's progress while it works, then the outcome and
 * effects, with its steps one click away. Nothing before the agent is tagged.
 */
export function AgentStatus({ about, className }: { about: ArtifactRef; className?: string }) {
  const { run, active, error } = useRunStatus(about);
  const { effects, loading } = useRunEffects(run && !active ? run.id : undefined);
  const [open, setOpen] = useState(false);
  if (error) return <Problem what="The agent's status" error={error} />;
  if (!run) return null;
  const waiting = run.status === "awaiting_approval";
  const working = active && !waiting;
  const ended = ENDED[run.status] ?? { label: run.status.replace("_", " "), tone: "neutral" as Tone };
  return (
    <div data-substation="agent-status" data-status={run.status} role={working ? "status" : undefined} className={className}>
      <Questions target={about} />
      <div data-substation="status-row">
        {working ? (
          <span data-substation="working">
            <span data-substation="status-text">Agent is working</span>
            <span data-substation="progress">{run.progress ?? (run.status === "queued" ? "Starting…" : "Reading the request…")}</span>
          </span>
        ) : waiting ? (
          <span data-substation="status-text">Waiting for your answer</span>
        ) : (
          <span data-substation="outcome">
            <Badge tone={ended.tone}>{ended.label}</Badge>
            {/* A done run shows in what it changed, below. One that changed nothing, or stopped, says why. */}
            {(run.status !== "done" || (!loading && !effects.length)) && run.summary && <span data-substation="summary">{run.summary}</span>}
          </span>
        )}
        <button type="button" data-substation="steps-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Hide steps" : "Steps"}
        </button>
      </div>
      {!active && <RunEffects runId={run.id} />}
      {open && <RunSteps runId={run.id} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// RunEffects
// ---------------------------------------------------------------------------

const OUTCOME: Record<RunEffect["outcome"], { label: string; tone: Tone }> = {
  applied: { label: "applied", tone: "success" },
  proposed: { label: "proposed", tone: "warning" },
  refused: { label: "refused", tone: "danger" },
};

const PROPOSAL: Record<Proposal["status"], { label: string; tone: Tone }> = {
  pending: { label: "waiting for approval", tone: "warning" },
  approved: { label: "approved", tone: "success" },
  applied: { label: "approved and applied", tone: "success" },
  rejected: { label: "rejected", tone: "neutral" },
  stale: { label: "not applied: out of date", tone: "neutral" },
};

/** A proposed effect, with its proposal's current status. */
function ProposedEffect({ effect }: { effect: RunEffect & { target: ArtifactRef; proposal: string } }) {
  const { proposals } = useProposals(effect.target);
  const proposal = proposals.find((p) => p.id === effect.proposal);
  const state = proposal ? PROPOSAL[proposal.status] : OUTCOME.proposed;
  return (
    <li data-substation="effect" data-outcome="proposed" data-status={proposal?.status}>
      <Place artifact={effect.target} proposal={effect.proposal}>{effect.label}</Place>
      <Badge tone={state.tone}>{state.label}</Badge>
    </li>
  );
}

/**
 * What a run changed, from the engine's record: each change applied, proposed
 * (with its live status) or refused, linking to where it acted. Renders
 * nothing for a run with no changes. Each reads as its tool's `label`.
 */
export function RunEffects({ runId, className }: { runId: string; className?: string }) {
  const { effects, error } = useRunEffects(runId);
  if (error) return <Problem what="The run's changes" error={error} />;
  if (!effects.length) return null;
  return (
    <ul data-substation="effects" className={className}>
      {effects.map((e) =>
        e.outcome === "proposed" && e.target && e.proposal ? (
          <ProposedEffect key={e.id} effect={e as RunEffect & { target: ArtifactRef; proposal: string }} />
        ) : (
          <li key={e.id} data-substation="effect" data-outcome={e.outcome}>
            {e.target ? <Place artifact={e.target}>{e.label}</Place> : <span data-substation="place">{e.label}</span>}
            <Badge tone={OUTCOME[e.outcome].tone}>{OUTCOME[e.outcome].label}</Badge>
            {e.outcome === "refused" && e.reason && <span data-substation="reason">{e.reason}</span>}
          </li>
        ),
      )}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// RunSteps
// ---------------------------------------------------------------------------

const CALL: Record<ToolResult["status"], { label: string; tone: Tone }> = {
  executed: { label: "applied", tone: "success" },
  proposed: { label: "proposal", tone: "warning" },
  denied: { label: "denied", tone: "danger" },
  error: { label: "error", tone: "danger" },
};

/** A short, readable version of a tool's input: string fields quoted, arrays counted, the rest as compact JSON. */
export function summarizeInput(input: unknown): string {
  if (!input || typeof input !== "object") return input === undefined ? "" : JSON.stringify(input);
  const parts = Object.entries(input as Record<string, unknown>).map(([k, v]) =>
    typeof v === "string" ? `${k}: “${v}”` : Array.isArray(v) ? `${k}: ${v.length} item${v.length === 1 ? "" : "s"}` : `${k}: ${JSON.stringify(v)}`,
  );
  const text = parts.join(" · ");
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

const since = (from: string, to: string) => `+${((Date.parse(to) - Date.parse(from)) / 1000).toFixed(1)}s`;

function Step({ entry, start }: { entry: RunDetailEntry; start: string }) {
  if (entry.kind === "progress") {
    return (
      <li data-substation="step" data-kind="progress">
        <span data-substation="step-text">{entry.message}</span> <span data-substation="time">{since(start, entry.ts)}</span>
      </li>
    );
  }
  if (entry.kind === "prompt") {
    return (
      <li data-substation="step" data-kind="prompt">
        <details>
          <summary>
            Prompt sent to the agent · {entry.tools.length} tools{entry.cuts?.length ? ` · ${entry.cuts.map((c) => c.section).join(", ")} cut to budget` : ""}
          </summary>
          <pre data-substation="prompt">{`${entry.user}\n\n--- system ---\n${entry.system}`}</pre>
        </details>
      </li>
    );
  }
  const quiet = entry.tool === "request_approval" ? "asked" : entry.readOnly ? "read" : undefined;
  const outcome = quiet && entry.result.status === "executed" ? { label: quiet, tone: "neutral" as Tone } : CALL[entry.result.status];
  const reason = entry.result.status === "error" ? entry.result.message : entry.result.reason;
  const finish = entry.tool === "finish";
  return (
    <li data-substation="step" data-kind="tool_call" data-tool={entry.tool} data-status={entry.result.status}>
      <div data-substation="step-head">
        <code>{entry.tool}</code>
        {!finish && <Badge tone={outcome.tone}>{outcome.label}</Badge>}
        <span data-substation="time">{since(start, entry.ts)}</span>
      </div>
      <p data-substation="step-input">{summarizeInput(entry.input)}</p>
      {reason && <p data-substation="reason">→ {reason}</p>}
    </li>
  );
}

/** What the agent did in one run, in order: progress lines, the prompt it got, and each tool call with the policy's outcome and reason. */
export function RunSteps({ runId, className }: { runId: string; className?: string }) {
  const { run, detail, loading, error } = useRun(runId);
  if (error) return <Problem what="The run" error={error} />;
  if (loading && !run) return <p data-substation="loading">Loading steps…</p>;
  if (!run) return null;
  return (
    <div data-substation="run-steps" className={className}>
      <p data-substation="run-meta">
        <code>{run.interaction}</code> · {run.harness ?? "not claimed yet"} · <code>{run.id}</code>
        {run.continues && (
          <>
            {" "}
            · continues <code>{run.continues.run}</code>
          </>
        )}
      </p>
      {detail.length === 0 ? (
        <p data-substation="empty">No steps yet.</p>
      ) : (
        <ol data-substation="steps">
          {detail.map((entry, i) => (
            <Step key={i} entry={entry} start={run.createdAt} />
          ))}
        </ol>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

type Answer = { choice: string } | { text: string };

function OpenQuestion({ request: q, answer }: { request: ApprovalRequest; answer: (id: string, value: Answer) => Promise<unknown> }) {
  const [text, setText] = useState("");
  // In flight, and after success until the question shows as answered: a second answer would only get a 409.
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const send = (value: Answer) => {
    setBusy(true);
    setError(undefined);
    answer(q.id, value).catch((err: Error) => {
      setError(err.message);
      setBusy(false);
    });
  };
  return (
    <div data-substation="question" data-status="pending">
      <p data-substation="question-label">Agent asks</p>
      <p data-substation="question-text">{q.question}</p>
      {q.options ? (
        <div data-substation="options">
          {q.options.map((option) => (
            <button key={option} type="button" data-substation="button" disabled={busy} onClick={() => send({ choice: option })}>
              {option}
            </button>
          ))}
        </div>
      ) : (
        <form
          data-substation="answer-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) send({ text });
          }}
        >
          <textarea rows={1} aria-label="Your answer to the agent" placeholder="Your answer…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={submitOnModEnter} />
          <button type="submit" data-substation="button" data-variant="primary" disabled={busy || !text.trim()}>
            Answer
          </button>
        </form>
      )}
      {error && (
        <p data-substation="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The agent's questions shown at `target`: open ones to answer (buttons, or free text), and answered or expired ones as a record. */
export function Questions({ target, className }: { target: ArtifactRef; className?: string }) {
  const { all, error, answer } = useApprovals(target);
  if (error) return <Problem what="The agent's questions" error={error} />;
  if (!all.length) return null;
  return (
    <div data-substation="questions" className={className}>
      {all.map((q) =>
        q.status === "pending" ? (
          <OpenQuestion key={q.id} request={q} answer={answer} />
        ) : (
          <div key={q.id} data-substation="question" data-status={q.status}>
            <p data-substation="question-label">Agent asked</p>
            <p data-substation="question-text">{q.question}</p>
            {q.status === "answered" ? (
              <p data-substation="question-answer">
                <strong>{q.answer?.by.name ?? q.answer?.by.id}:</strong> {[q.answer?.choice, q.answer?.text].filter(Boolean).join(". ")}
              </p>
            ) : (
              <p data-substation="question-closed">Closed without an answer. Mention the agent again to pick this up.</p>
            )}
          </div>
        ),
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Proposals
// ---------------------------------------------------------------------------

function ProposalCard({ call, render }: { call: ToolCallView; render: (call: ToolCallView) => ReactNode }) {
  const client = useSubstation();
  // In flight, and after success until the new status arrives: a second click would only get a 409.
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const card = useRef<HTMLElement>(null);
  const act = (command: "approve" | "reject") => {
    setBusy(true);
    setError(undefined);
    client[command](call.id).then(
      () => card.current?.focus(), // the buttons go away; keep keyboard focus here
      (err: Error) => {
        setError(err.message);
        setBusy(false);
      },
    );
  };
  const pending = call.status === "pending";
  const direct = call.status === "executed";
  const state = call.status === "executed" ? { label: "applied", tone: "success" as Tone } : PROPOSAL[call.status];
  return (
    <article ref={card} tabIndex={-1} data-substation="proposal" data-status={call.status} data-substation-proposal={direct ? undefined : call.id}>
      <header data-substation="proposal-head">
        <span data-substation="title">{direct ? "Applied directly" : pending ? "Suggested change" : "Suggestion"}</span>
        <Badge tone={state.tone}>{pending ? "pending" : state.label}</Badge>
      </header>
      {pending ? (
        <div data-substation="proposal-body">{render(call)}</div>
      ) : (
        // Settled or applied: the artifact already shows the outcome; the change and why stay one click away.
        <details data-substation="proposal-body">
          <summary>Details</summary>
          {call.proposal?.staleReason && <p data-substation="reason">{call.proposal.staleReason}</p>}
          {direct && call.reason && <p data-substation="reason">{call.reason}</p>}
          {render(call)}
        </details>
      )}
      {pending && (
        <div data-substation="actions">
          <button type="button" data-substation="button" data-variant="primary" disabled={busy} onClick={() => act("approve")}>
            Accept
          </button>
          <button type="button" data-substation="button" disabled={busy} onClick={() => act("reject")}>
            Reject
          </button>
        </div>
      )}
      {error && (
        <p data-substation="error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

/**
 * The agent's calls of `tool` on `target`: every pending proposal with Accept
 * and Reject, calls the policy applied directly (seen live on this page), then
 * the latest `settled` decided proposals. `render` draws the change itself
 * from `call.input`. `direct={false}` leaves out the calls applied directly,
 * for a tool whose direct changes already show on the page (a ticket's status).
 */
export function Proposals({
  target,
  tool,
  render,
  settled = 3,
  direct: showDirect = true,
  className,
}: {
  target: ArtifactRef;
  tool: string;
  render: (call: ToolCallView) => ReactNode;
  settled?: number;
  direct?: boolean;
  className?: string;
}) {
  const { calls, error } = useToolCalls(tool, target);
  if (error) return <Problem what="The agent's suggestions" error={error} />;
  const pending = calls.filter((c) => c.status === "pending").reverse();
  const direct = showDirect ? calls.filter((c) => c.status === "executed").reverse() : [];
  const decided = calls.filter((c) => c.status !== "pending" && c.status !== "executed").slice(-settled).reverse();
  const shown = [...pending, ...direct, ...decided];
  if (!shown.length) return null;
  return (
    <div data-substation="proposals" className={className}>
      {shown.map((call) => (
        <ProposalCard key={call.id} call={call} render={render} />
      ))}
    </div>
  );
}
