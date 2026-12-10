/**
 * Mocked model for tests, CI and replay: Pi's faux provider with a scripted
 * sequence of tool calls for the hero scenario (align §7 and §12 with the
 * playbook). It reads the thread id from the system prompt.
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

let model: Model<any> | undefined;

export function mockModel(): Model<any> {
  if (model) return model;
  const registration = registerFauxProvider({ provider: "mock", models: [{ id: "scripted" }] });
  const step: FauxResponseFactory = (context) => {
    registration.appendResponses([step]); // serve every run, forever
    const turn = context.messages.filter((m) => m.role === "assistant").length;
    const threadId = /"threadId":\s*"([^"]+)"/.exec(context.systemPrompt ?? "")?.[1] ?? "unknown";
    const script = [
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
      [fauxToolCall("reply_to_thread", { threadId, body: "I aligned §7 with the playbook's cap (12 months' fees) and changed §12 so indemnities sit under the same cap. Both edits are waiting for your approval." })],
      [fauxToolCall("finish", { outcome: "done", summary: "Proposed edits to §7 and §12 to match the playbook's liability cap." })],
    ];
    const calls = script[Math.min(turn, script.length - 1)]!;
    return fauxAssistantMessage(calls, { stopReason: "toolUse" });
  };
  registration.setResponses([step]);
  model = registration.getModel();
  return model;
}
