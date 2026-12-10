/**
 * Mocked model for tests, CI and replay: Pi's faux provider with scripted
 * tool calls. Scenarios, chosen from the system prompt:
 * - hero: align §7 and §12 with the playbook (read, propose, reply, finish);
 * - "ask first" in the comment: request_approval (Rewrite / Just flag), then
 *   finish needs_input; the continuation run follows the answer.
 */
import {
  fauxAssistantMessage,
  fauxToolCall,
  registerFauxProvider,
  type FauxResponseFactory,
  type Model,
} from "@mariozechner/pi-ai";

const S7_OLD = "two (2) times the fees paid by Customer in the twenty-four (24) months preceding the claim";
const S7_NEW = "the fees paid by Customer in the twelve (12) months preceding the claim";
const S12_OLD = "are subject to a cap of three (3) times the fees paid in the twelve (12) months preceding the claim, notwithstanding Section 7";
const S12_NEW = "are subject to the limitation of liability in Section 7";

const REWRITE = "Rewrite both clauses";
const FLAG = "Just flag it";

let model: Model<any> | undefined;

/** The reply depends on what the user's approval rules did with propose_edit. */
function editReply(context: Parameters<FauxResponseFactory>[0]): string {
  const result = [...context.messages].reverse().find((m) => m.role === "toolResult" && m.toolName === "propose_edit");
  const text = result?.role === "toolResult" ? result.content.map((c) => (c.type === "text" ? c.text : "")).join("") : "";
  if (result?.role === "toolResult" && result.isError) {
    const reason = text.replace(/^(Error: )?(Denied: )?/, "").replace(/ Do not retry.*$/, "");
    return `I could not change the contract: ${reason} §7 and §12 still differ from the playbook's cap (12 months' fees); please update them or change the rule.`;
  }
  if (text.includes("Proposal")) {
    return "I aligned §7 with the playbook's cap (12 months' fees) and changed §12 so indemnities sit under the same cap. Both edits are waiting for your approval.";
  }
  return "Your approval rules let me apply this directly: §7 now caps liability at 12 months' fees, and §12 puts indemnities under the same cap.";
}

export function mockModel(): Model<any> {
  if (model) return model;
  const registration = registerFauxProvider({ provider: "mock", models: [{ id: "scripted" }] });
  const step: FauxResponseFactory = (context) => {
    registration.appendResponses([step]); // serve every run, forever
    const turn = context.messages.filter((m) => m.role === "assistant").length;
    const prompt = context.systemPrompt ?? "";
    const threadId = /"threadId":\s*"([^"]+)"/.exec(prompt)?.[1] ?? "unknown";
    const request = /"request":\s*"([^"]*)"/.exec(prompt)?.[1] ?? "";
    const continuing = prompt.includes("## Continuation");
    const answer = /answered: (.*)\.$/m.exec(prompt)?.[1] ?? "";

    const ask = [
      [
        fauxToolCall("report_progress", { message: "Checking how you want this handled…" }),
        fauxToolCall("request_approval", {
          question: "§7 and §12 both differ from the playbook's cap. Should I rewrite both clauses, or just flag the inconsistency?",
          options: [REWRITE, FLAG],
          target: `thread:${threadId}`,
        }),
      ],
      [fauxToolCall("finish", { outcome: "needs_input", summary: "Asked whether to rewrite §7 and §12 or only flag them." })],
    ];
    const flag = [
      [fauxToolCall("reply_to_thread", { threadId, body: "Flagged: §7 caps liability at 2x fees over 24 months and §12 sets a separate 3x indemnity cap; the playbook allows 12 months' fees for both. I left the text as is." })],
      [fauxToolCall("finish", { outcome: "done", summary: "Flagged the inconsistency between §7, §12 and the playbook." })],
    ];
    const rewrite = [
      [fauxToolCall("report_progress", { message: "Reading the playbook…" }), fauxToolCall("read_document", { docId: "playbook" })],
      [
        fauxToolCall("report_progress", { message: "Drafting edits to §7 and §12…" }),
        fauxToolCall("propose_edit", {
          docId: "contract",
          edits: [
            { find: S7_OLD, replace: S7_NEW, rationale: "Playbook: cap at 12 months' fees, no multiples." },
            { find: S12_OLD, replace: S12_NEW, rationale: "Playbook: indemnities sit under the general cap." },
          ],
        }),
      ],
      [fauxToolCall("reply_to_thread", { threadId, body: editReply(context) })],
      [fauxToolCall("finish", { outcome: "done", summary: "Proposed edits to §7 and §12 to match the playbook's liability cap." })],
    ];
    const script = /ask first/i.test(request) && !continuing ? ask : continuing && answer.includes(FLAG) ? flag : rewrite;
    const calls = script[Math.min(turn, script.length - 1)]!;
    return fauxAssistantMessage(calls, { stopReason: "toolUse" });
  };
  registration.setResponses([step]);
  model = registration.getModel();
  return model;
}
