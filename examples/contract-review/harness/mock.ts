/**
 * Mocked model for the no-key demo, tests, CI and replay: Pi's faux provider
 * with scripted tool calls. It knows only the demo's scenarios, chosen from
 * the system prompt:
 * - hero: "@agent align this with our liability cap in the playbook" on the
 *   contract: read the playbook, propose edits to §7 and §12, reply, finish;
 * - the same with "ask first": request_approval (Rewrite / Just flag), then
 *   finish needs_input; the continuation run follows the answer.
 * - tasks: "@agent take this one" on the ticket "Check the Northwind MSA…":
 *   move it to In progress, read both documents, move it to Ready for review back to
 *   the requester, comment with the findings;
 * - "@agent create the follow-ups and assign them" on the same ticket: create
 *   three follow-ups (two for Sam, one for Alex) and say so.
 * Anything else gets an honest reply saying so. To demo new agent behaviour
 * without an API key, add a scenario here (and an e2e case to guard it).
 *
 * AGENTOS_MOCK_DELAY_MS (default 600) pauses before each step, so the UI's
 * progress line is visible; e2e and replay set it to 0.
 */
import {
  fauxAssistantMessage,
  fauxToolCall,
  registerFauxProvider,
  type Context,
  type FauxResponseFactory,
  type Model,
} from "@mariozechner/pi-ai";

const S7_OLD = "two (2) times the fees paid by Customer in the twenty-four (24) months preceding the claim";
const S7_NEW = "the fees paid by Customer in the twelve (12) months preceding the claim";
const S12_OLD = "are subject to a cap of three (3) times the fees paid in the twelve (12) months preceding the claim, notwithstanding Section 7";
const S12_NEW = "are subject to the limitation of liability in Section 7";

const REWRITE = "Rewrite both clauses";
const FLAG = "Just flag it";
/** A question asks for an answer, not edits: the scripted scenarios only edit, so these get the honest reply. */
const isQuestion = (request: string) => /\?\s*$/.test(request.trim()) || /^(@agent\s+)?(is|are|does|do|what|why|how|can|could|should)\b/i.test(request.trim());

const SCRIPTED = "\"@agent align this with our liability cap in the playbook\" on the contract (I propose edits to §7 and §12), optionally with \"ask first\"";
const TASK_SCRIPTED = "\"@agent take this one\" or \"@agent create the follow-ups and assign them\" on the task \"Check the Northwind MSA against our playbook\"";
const REAL_MODEL = "set ANTHROPIC_API_KEY (or OPENAI_API_KEY or GEMINI_API_KEY) in examples/contract-review/.env and restart the app";

let model: Model<any> | undefined;

/** A string field of the context JSON in the system prompt, e.g. thread.request (JSON escapes, quotes included, are decoded). */
function field(prompt: string, name: string): string | undefined {
  const context = prompt.slice(Math.max(0, prompt.indexOf("## Context")));
  const m = new RegExp(`"${name}":\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(context);
  return m ? (JSON.parse(m[1]!) as string) : undefined;
}

/** What happened to the last propose_edit call: proposed, executed (applied directly), denied or error. */
function editOutcome(context: Context): { status: string; text: string } {
  const result = [...context.messages].reverse().find((m) => m.role === "toolResult" && m.toolName === "propose_edit");
  if (result?.role !== "toolResult") return { status: "none", text: "" };
  const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("");
  const status =
    (result.details as { status?: string } | undefined)?.status ??
    (result.isError ? (/not allowed|denied/i.test(text) ? "denied" : "error") : /proposal/i.test(text) ? "proposed" : "executed");
  return { status, text };
}

const replies: Record<string, (text: string) => string> = {
  proposed: () => "I've made a new suggestion: §7 now uses the playbook's cap (12 months' fees), and §12 puts indemnities under the same cap. Please review it.",
  executed: (text) =>
    /You asked for a direct edit/.test(text)
      ? "Done: I edited §7 and §12 directly. Liability is now capped at 12 months' fees, and indemnities sit under the same cap."
      : "Your approval rules let me apply this directly: §7 now caps liability at 12 months' fees, and §12 puts indemnities under the same cap.",
  denied: (text) =>
    `I could not change the contract: ${text.match(/Rule for .*?: edits are not allowed\./g)?.join(" ") ?? text} §7 and §12 still differ from the playbook's cap (12 months' fees); please update them or change the rule.`,
  error: () => "I could not edit §7 and §12: the text I quoted is no longer in the contract, so it may already match the playbook.",
};
const summaries: Record<string, [outcome: "done" | "failed", summary: string]> = {
  proposed: ["done", "Proposed edits to §7 and §12 to match the playbook's liability cap."],
  executed: ["done", "Applied edits to §7 and §12 directly."],
  denied: ["done", "An approval rule refused the edits; told the user why."],
  error: ["failed", "The edits could not be applied: the quoted text is no longer in the contract."],
};

export function mockModel(): Model<any> {
  if (model) return model;
  const delayMs = Number(process.env.AGENTOS_MOCK_DELAY_MS ?? 600) || 0;
  const registration = registerFauxProvider({ provider: "mock", models: [{ id: "scripted" }] });
  const step: FauxResponseFactory = async (context, options) => {
    registration.appendResponses([step]); // serve every run, forever
    if (delayMs > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delayMs);
        options?.signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
      });
    }
    const turn = context.messages.filter((m) => m.role === "assistant").length;
    const prompt = context.systemPrompt ?? "";
    const tools = (context.tools ?? []).map((t) => t.name);
    const threadId = field(prompt, "threadId");
    const request = field(prompt, "request") ?? "";
    const continuation = prompt.split("## Continuation")[1];
    // The answer follows the word "answered"; the question before it is not the answer.
    const answer = continuation === undefined ? "" : continuation.slice(Math.max(0, continuation.search(/answered/i)));

    const unknownInteraction = [[fauxToolCall("finish", { outcome: "failed", summary: `Mocked model: no scenario for an interaction with the tools ${tools.join(", ")}. Add one in harness/mock.ts, or ${REAL_MODEL}.` })]];
    const unknownRequest = [
      [fauxToolCall("reply_to_thread", { threadId, body: `I'm the mocked model, so I only know the scripted demo: ${SCRIPTED}. To ask me anything else, ${REAL_MODEL}.` })],
      [fauxToolCall("finish", { outcome: "failed", summary: "The mocked model has no scenario for this request." })],
    ];
    const ask = [
      [
        fauxToolCall("report_progress", { message: "Checking how you want this handled…" }),
        fauxToolCall("request_approval", {
          question: "§7 and §12 both differ from the playbook's cap. Should I rewrite both clauses, or just flag the inconsistency?",
          options: [REWRITE, FLAG],
        }),
      ],
      [fauxToolCall("finish", { outcome: "needs_input", summary: "Asked whether to rewrite §7 and §12 or only flag them." })],
    ];
    const flag = [
      [fauxToolCall("reply_to_thread", { threadId, body: "Flagged: §7 caps liability at 2x fees over 24 months and §12 sets a separate 3x indemnity cap; the playbook allows 12 months' fees for both. I left the text as is." })],
      [fauxToolCall("finish", { outcome: "done", summary: "Flagged the inconsistency between §7, §12 and the playbook." })],
    ];
    const outcome = editOutcome(context);
    const [finishedAs, summary] = summaries[outcome.status] ?? summaries.error!;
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
      [fauxToolCall("reply_to_thread", { threadId, body: (replies[outcome.status] ?? replies.error!)(outcome.text) })],
      [fauxToolCall("finish", { outcome: finishedAs, summary })],
    ];

    const taskId = field(prompt, "taskId");
    if (tools.includes("comment_on_task") && taskId) {
      const requestedBy = field(prompt, "requestedBy") ?? "u_demo";
      const work = [
        [fauxToolCall("report_progress", { message: "Picking up the ticket…" }), fauxToolCall("update_task", { taskId, status: "in_progress", assignee: "agent" })],
        [
          fauxToolCall("report_progress", { message: "Reading the contract and the playbook…" }),
          fauxToolCall("read_document", { docId: "contract" }),
          fauxToolCall("read_document", { docId: "playbook" }),
        ],
        [fauxToolCall("report_progress", { message: "Updating the ticket…" }), fauxToolCall("update_task", { taskId, status: "in_review", assignee: requestedBy })],
        [
          fauxToolCall("comment_on_task", {
            taskId,
            body: "Checked the MSA against the playbook. Two clauses need Legal: §7 caps liability at 2x fees over 24 months (playbook: 12 months' fees, no multiples), and §12 gives indemnities a separate 3x cap \"notwithstanding Section 7\" (playbook: same cap as §7). Everything else matches. I've moved this to Ready for review and assigned it back to you.",
          }),
        ],
        [fauxToolCall("finish", { outcome: "done", summary: "Checked the MSA against the playbook: §7 and §12 need Legal. Ticket moved to Ready for review." })],
      ];
      const followUp = (title: string, body: string, assignee: string) => fauxToolCall("create_task", { parentId: taskId, title, body, assignee });
      const assign = [
        [fauxToolCall("report_progress", { message: "Reading the contract…" }), fauxToolCall("read_document", { docId: "contract" })],
        [
          fauxToolCall("report_progress", { message: "Creating follow-ups…" }),
          followUp("Approve the §7 liability cap change", "§7 caps liability at 2x fees over 24 months; the playbook allows 12 months' fees. Decide whether to send Northwind the playbook wording.", requestedBy),
          followUp("Bring §12 indemnities under the general cap", "§12 has a separate 3x indemnity cap \"notwithstanding Section 7\". The playbook says indemnities sit under the §7 cap.", requestedBy),
          followUp("Check the revenue impact of a 12-month cap", "If Northwind accepts the playbook cap, our exposure drops from 2x fees over 24 months to 12 months' fees. Confirm Finance is fine with that.", "u_alex"),
        ],
        [fauxToolCall("report_progress", { message: "Updating the ticket…" }), fauxToolCall("update_task", { taskId, status: "in_review", assignee: requestedBy })],
        [fauxToolCall("comment_on_task", { taskId, body: "I've created three follow-ups under this ticket: two for you (§7 and §12) and one for Alex (Finance), on the revenue impact of the new cap. I've moved this to Ready for review so you can check the split." })],
        [fauxToolCall("finish", { outcome: "done", summary: "Created three follow-ups (two for Sam, one for Alex). Ticket moved to Ready for review." })],
      ];
      const unknownTask = [
        [fauxToolCall("comment_on_task", { taskId, body: `I'm the mocked model, so I only know the scripted demo: ${TASK_SCRIPTED}. To ask me anything else, ${REAL_MODEL}.` })],
        [fauxToolCall("finish", { outcome: "failed", summary: "The mocked model has no scenario for this request." })],
      ];
      const taskScript = taskId !== "t_check" || isQuestion(request)
        ? unknownTask
        : /assign|follow.?up|split|break|hand out|delegate/i.test(request)
          ? assign
          : /take|check|review|look|handle|pick|do (this|it)/i.test(request)
            ? work
            : unknownTask;
      return fauxAssistantMessage(taskScript[Math.min(turn, taskScript.length - 1)]!, { stopReason: "toolUse" });
    }

    const script = !["read_document", "propose_edit", "reply_to_thread"].every((t) => tools.includes(t)) || !threadId
      ? unknownInteraction
      : field(prompt, "id") !== "contract" || !/\balign|liabilit|\bcap\b|playbook|indemn/i.test(request) || isQuestion(request)
        ? unknownRequest
        : /ask first/i.test(request) && continuation === undefined
          ? ask
          : continuation !== undefined && answer.includes(FLAG)
            ? flag
            : rewrite;
    const calls = script[Math.min(turn, script.length - 1)]!;
    return fauxAssistantMessage(calls, { stopReason: "toolUse" });
  };
  registration.setResponses([step]);
  model = registration.getModel();
  return model;
}
