/** The agent's edits: every pending proposal with Accept and Reject, the latest settled ones, and edits applied directly. */
import type { Proposal } from "@agentos/core";
import { useToolCall } from "@agentos/react";
import { Check, Zap, X } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProposeEditInput } from "@/lib/api";
import { cn } from "@/lib/utils";

/** How many accepted, rejected or stale suggestions stay listed under the pending ones. */
const SETTLED_SHOWN = 3;

function Edits({ input, rationale }: { input: unknown; rationale?: boolean }) {
  const parsed = ProposeEditInput.safeParse(input);
  if (!parsed.success) return null;
  return parsed.data.edits.map((e, i) => (
    <div key={i} className="text-xs wrap-anywhere">
      <del className="tc-del">{e.find}</del> <ins className="tc-ins">{e.replace}</ins>
      {rationale && <p className="mt-0.5 text-muted-foreground">{e.rationale}</p>}
    </div>
  ));
}

function editCount(input: unknown): string {
  const n = ProposeEditInput.safeParse(input).data?.edits.length ?? 0;
  return n === 1 ? "1 edit" : `${n} edits`;
}

function SuggestionCard({ proposal: p, approve, reject }: { proposal: Proposal; approve: (id: string) => Promise<unknown>; reject: (id: string) => Promise<unknown> }) {
  // In flight, and after success until the proposal's new status arrives: a second click would only get a 409.
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const act = (command: (id: string) => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    command(p.id).then(
      () => card.current?.focus(), // the buttons go away; keep keyboard focus here
      (err: Error) => {
        setError(err.message);
        setBusy(false);
      },
    );
  };
  const pending = p.status === "pending";
  return (
    <Card
      ref={card}
      tabIndex={-1}
      className={cn("outline-none focus-visible:ring-2 focus-visible:ring-ring", !pending && "opacity-70")}
      data-testid="suggestion"
      data-status={p.status}
      data-proposal-id={p.id}
    >
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          Suggested edits
          <Badge variant={pending ? "warning" : p.status === "applied" ? "success" : "secondary"}>{p.status}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {p.status === "stale" && (
          <p className="text-xs" data-testid="stale-reason">
            Not applied: the text it quotes changed after it was suggested. Ask the agent again for a new suggestion.
          </p>
        )}
        {pending ? (
          <Edits input={p.input} rationale />
        ) : (
          // Settled: a short record; the document already shows the outcome.
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">Details</summary>
            <div className="mt-2 flex flex-col gap-2">
              {/* The app's check, written for the agent: which quote no longer matches, and the closest text. */}
              {p.staleReason && <p className="wrap-anywhere">{p.staleReason}</p>}
              <Edits input={p.input} />
            </div>
          </details>
        )}
        {pending && (
          <div className="mt-1 flex gap-2">
            <Button size="xs" onClick={() => act(approve)} disabled={busy} data-testid="accept">
              <Check /> Accept
            </Button>
            <Button size="xs" variant="outline" onClick={() => act(reject)} disabled={busy} data-testid="reject">
              <X /> Reject
            </Button>
          </div>
        )}
        {error && <p className="text-xs text-red-700 wrap-anywhere" role="alert">{error}</p>}
      </CardContent>
    </Card>
  );
}

export function Suggestions({
  docId,
  proposals,
  error,
  approve,
  reject,
}: {
  docId: string;
  proposals: Proposal[];
  /** useProposals' load error. */
  error: Error | undefined;
  approve: (id: string) => Promise<unknown>;
  reject: (id: string) => Promise<unknown>;
}) {
  // Edits the approval rules let through without a proposal (seen live on this page), with the policy's reason.
  const applied = useToolCall("propose_edit", {
    target: `doc:${docId}`,
    render: (call) =>
      call.status === "executed" && (
        <Card key={call.id} data-testid="applied-directly">
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-1.5"><Zap className="size-4" /> Edited directly</span>
              <Badge variant="success">applied</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {/* Already in the document: a one-line record, with the edits and the reason one click away. */}
            <p className="text-xs">{editCount(call.input)} applied to the document. No approval was needed.</p>
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">Details</summary>
              <div className="mt-2 flex flex-col gap-2">
                <Edits input={call.input} />
                {call.reason && <p className="wrap-anywhere" data-testid="applied-reason">{call.reason}</p>}
              </div>
            </details>
          </CardContent>
        </Card>
      ),
  });
  const appliedDirectly = applied.rendered.filter(Boolean);
  const edits = proposals.filter((p) => p.action === "propose_edit");
  // Every pending proposal stays reachable; settled ones are only a short history. Newest first.
  const shown = [...edits.filter((p) => p.status === "pending").reverse(), ...edits.filter((p) => p.status !== "pending").slice(-SETTLED_SHOWN).reverse()];
  // Both lists load the document's proposals, so one failure is reported once.
  const problem = error ?? applied.error;
  if (!shown.length && !appliedDirectly.length && !problem) return null;
  return (
    <div className="flex flex-col gap-3">
      {problem && <p className="rounded-md bg-red-50 p-2 text-xs text-red-700 wrap-anywhere" role="alert">Suggestions could not be loaded: {problem.message}</p>}
      {appliedDirectly}
      {shown.map((p) => (
        <SuggestionCard key={p.id} proposal={p} approve={approve} reject={reject} />
      ))}
    </div>
  );
}
