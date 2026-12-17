/** The agent's edits to a document, in @agentos/react's <Proposals>; the demo only draws what an edit changes. */
import { Proposals } from "@agentos/react";
import { ProposeEditInput } from "@/lib/api";

function Edits({ input, pending }: { input: unknown; pending: boolean }) {
  const parsed = ProposeEditInput.safeParse(input);
  if (!parsed.success) return null;
  return parsed.data.edits.map((e, i) => (
    <div key={i} className="text-xs wrap-anywhere">
      <del className="tc-del">{e.find}</del> <ins className="tc-ins">{e.replace}</ins>
      {pending && <p className="mt-0.5 text-muted-foreground">{e.rationale}</p>}
    </div>
  ));
}

export function Suggestions({ docId }: { docId: string }) {
  return <Proposals target={`doc:${docId}`} tool="propose_edit" render={(call) => <Edits input={call.input} pending={call.status === "pending"} />} />;
}
