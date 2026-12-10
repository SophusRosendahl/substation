/** Pending proposals as a list of tracked changes with Accept and Reject. */
import type { Proposal } from "@agentos/core";
import { useToolCall } from "@agentos/react";
import { Check, Zap, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProposeEditInput } from "@/lib/api";

export function Suggestions({
  docId,
  proposals,
  onAccept,
  onReject,
}: {
  docId: string;
  proposals: Proposal[];
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
}) {
  // Edits an approval rule let through without a proposal (seen live in this session).
  const appliedDirectly = useToolCall("propose_edit", {
    target: `doc:${docId}`,
    render: (call) => {
      if (call.status !== "executed") return null;
      const input = ProposeEditInput.safeParse(call.input);
      return (
        <Card key={call.run} data-testid="applied-directly">
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-1.5"><Zap className="size-4" /> Applied directly</span>
              <Badge variant="success">by rule</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {input.success && input.data.edits.map((e, i) => (
              <div key={i} className="text-xs">
                <span className="tc-del">{e.find}</span> <span className="tc-ins">{e.replace}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      );
    },
  }).filter(Boolean);
  const recent = proposals.filter((p) => p.action === "propose_edit").slice(-5).reverse();
  if (!recent.length && !appliedDirectly.length) return null;
  return (
    <div className="flex flex-col gap-3">
      {appliedDirectly}
      {recent.map((p) => {
        const input = ProposeEditInput.safeParse(p.input);
        return (
          <Card key={p.id} data-testid="suggestion" data-status={p.status}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                Suggested edits
                <Badge variant={p.status === "pending" ? "warning" : p.status === "applied" ? "success" : "secondary"}>{p.status}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {input.success &&
                input.data.edits.map((e, i) => (
                  <div key={i} className="text-xs">
                    <span className="tc-del">{e.find}</span> <span className="tc-ins">{e.replace}</span>
                    <p className="mt-0.5 text-muted-foreground">{e.rationale}</p>
                  </div>
                ))}
              {p.status === "pending" && (
                <div className="mt-1 flex gap-2">
                  <Button size="xs" onClick={() => onAccept(p.id)} data-testid="accept">
                    <Check /> Accept
                  </Button>
                  <Button size="xs" variant="outline" onClick={() => onReject(p.id)}>
                    <X /> Reject
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
