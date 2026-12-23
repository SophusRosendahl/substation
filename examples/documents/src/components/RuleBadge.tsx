import type { Rule } from "@/lib/api";

export const decisionLabel: Record<Rule["decision"], string> = {
  auto: "Apply directly",
  propose: "Ask for approval",
  deny: "Never allow",
};

export function RuleBadge({ decision }: { decision: Rule["decision"] }) {
  return <span className={`badge badge-${decision}`}>{decisionLabel[decision]}</span>;
}
