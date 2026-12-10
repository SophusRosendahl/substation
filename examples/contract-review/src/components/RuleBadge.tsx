import { Badge } from "@/components/ui/badge";
import type { Rule } from "@/lib/api";

export const decisionLabel: Record<Rule["decision"], string> = {
  auto: "Apply directly",
  propose: "Ask for approval",
  deny: "Never allow",
};

export function RuleBadge({ decision }: { decision: Rule["decision"] }) {
  const variant = decision === "auto" ? "success" : decision === "deny" ? "destructive" : "warning";
  return <Badge variant={variant}>{decisionLabel[decision]}</Badge>;
}
