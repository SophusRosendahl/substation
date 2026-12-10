/** Pending proposals as a list of tracked changes with Accept and Reject. */
import type { Proposal } from "@agentos/core";
import { Check, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProposeEditInput } from "@/lib/api";

export function Suggestions({ proposals, onAccept, onReject }: { proposals: Proposal[]; onAccept: (id: string) => void; onReject: (id: string) => void }) {
  const recent = proposals.filter((p) => p.action === "propose_edit").slice(-5).reverse();
  if (!recent.length) return null;
  return (
    <div className="flex flex-col gap-3">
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
