/**
 * The React connector's components and `runEffects`, rendered to HTML with
 * react-dom/server against a fake client (no browser, no engine).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ApprovalRequest, Proposal, RunDetailEntry, RunView } from "@agentos/core";
import { AgentosProvider, AgentStatus, Proposals, Questions, RunEffects, runEffects, type AgentosBrowserClient, type ToolCallView } from "../dist/index.js";

const ts = "2026-12-17T10:00:00.000Z";
const loaded = <T>(data: T) => ({ data, loading: false, error: undefined });

const detail: RunDetailEntry[] = [
  { kind: "prompt", ts, system: "s", user: "u", tools: ["read_document", "propose_edit"] },
  { kind: "tool_call", ts, tool: "read_document", input: { docId: "playbook" }, result: { status: "executed", output: {}, text: "" }, readOnly: true },
  { kind: "tool_call", ts, tool: "propose_edit", input: { docId: "contract" }, target: "doc:contract", result: { status: "proposed", proposalId: "p_1", reason: "Rule for §7: edits need approval.", text: "" } },
  { kind: "tool_call", ts, tool: "propose_edit", input: { docId: "contract" }, target: "doc:contract", result: { status: "denied", reason: "Rule for §12: edits are not allowed.", text: "" } },
  { kind: "tool_call", ts, tool: "reply_to_thread", input: { body: "Done" }, target: "thread:c_1", result: { status: "executed", output: {}, text: "" } },
  { kind: "tool_call", ts, tool: "reply_to_thread", input: {}, result: { status: "error", message: "bad", text: "" } },
  { kind: "tool_call", ts, tool: "finish", input: { outcome: "done", summary: "ok" }, result: { status: "executed", output: {}, text: "" } },
];

function run(status: RunView["status"], extra: Partial<RunView> = {}): RunView {
  return { id: "r_1", interaction: "comment.mention", status, about: "comment:c_1", group: "thread:c_1", actor: { kind: "agent", id: "agent" }, inputs: [1], createdAt: ts, ...extra } as RunView;
}

const proposal: Proposal = { id: "p_1", run: "r_1", action: "propose_edit", input: { docId: "contract" }, target: "doc:contract", status: "pending", createdAt: ts };

/** A client whose caches hold the given data; subscriptions do nothing. */
function fakeClient(data: { runs?: RunView[]; detail?: RunDetailEntry[]; approvals?: ApprovalRequest[]; proposals?: Proposal[]; calls?: ToolCallView[]; error?: Error }) {
  const none = () => () => {};
  const answer = <T>(value: T) => (data.error ? { data: undefined, loading: false, error: data.error } : loaded(value));
  return {
    subscribeRuns: none,
    runs: () => answer(data.runs ?? []),
    subscribeRun: none,
    run: () => answer({ run: data.runs?.[0], detail: data.detail ?? [] }),
    subscribeApprovals: none,
    approvals: () => answer(data.approvals ?? []),
    subscribeProposals: none,
    proposals: () => answer(data.proposals ?? []),
    subscribeToolCalls: none,
    toolCalls: () => answer(data.calls ?? []),
  } as unknown as AgentosBrowserClient;
}

const html = (client: AgentosBrowserClient, node: ReactNode, onNavigate?: () => void) =>
  renderToStaticMarkup(h(AgentosProvider, { client, children: node, ...(onNavigate ? { onNavigate } : {}) }));

test("runEffects keeps the app's changes: applied, proposed and refused, not reads, errors or built-in tools", () => {
  const effects = runEffects("r_1", detail);
  assert.deepEqual(
    effects.map((e) => [e.id, e.tool, e.outcome, e.target, e.proposal]),
    [
      ["r_1#2", "propose_edit", "proposed", "doc:contract", "p_1"],
      ["r_1#3", "propose_edit", "refused", "doc:contract", undefined],
      ["r_1#4", "reply_to_thread", "applied", "thread:c_1", undefined],
    ],
  );
  assert.equal(effects[1]!.reason, "Rule for §12: edits are not allowed.");
});

test("AgentStatus shows the progress line while the agent works, and no effects yet", () => {
  const out = html(fakeClient({ runs: [run("running", { progress: "Reading the playbook…" })], detail }), h(AgentStatus, { about: "comment:c_1" }));
  assert.match(out, /data-status="running" role="status"/);
  assert.match(out, /Agent is working.*Reading the playbook…/);
  assert.doesNotMatch(out, /data-agentos="effects"/);
});

test("AgentStatus shows the outcome and the run's effects, with the proposal's live status", () => {
  const client = fakeClient({ runs: [run("done")], detail, proposals: [proposal] });
  const out = html(client, h(AgentStatus, { about: "comment:c_1" }));
  assert.match(out, /data-tone="success">done</);
  assert.match(out, /propose_edit on doc:contract.*waiting for approval/);
  assert.match(out, /data-outcome="refused".*refused.*Rule for §12: edits are not allowed\./);
  // Without onNavigate the places are plain text; with it they are links.
  assert.doesNotMatch(out, /data-agentos="link"/);
  assert.match(html(client, h(RunEffects, { runId: "r_1" }), () => {}), /<button type="button" data-agentos="link">propose_edit on doc:contract<\/button>/);
  // The provider's describeEffect words effects in the app's terms; a describe prop overrides it.
  const worded = (node: ReactNode) => renderToStaticMarkup(h(AgentosProvider, { client, describeEffect: (e) => `app: ${e.tool}`, children: node }));
  assert.match(worded(h(AgentStatus, { about: "comment:c_1" })), /app: propose_edit/);
  assert.match(worded(h(RunEffects, { runId: "r_1", describe: () => "mine" })), /mine/);
});

test("AgentStatus says why a run stopped, and waits visibly for an answer", () => {
  assert.match(html(fakeClient({ runs: [run("failed", { summary: "The model was unreachable." })] }), h(AgentStatus, { about: "comment:c_1" })), /failed<\/span><span data-agentos="summary">The model was unreachable\./);
  assert.match(html(fakeClient({ runs: [run("awaiting_approval")] }), h(AgentStatus, { about: "comment:c_1" })), /Waiting for your answer/);
});

test("Questions: an open question has its options as buttons; an answered one shows the answer", () => {
  const open: ApprovalRequest = { id: "a_1", run: "r_1", question: "Rewrite §7 or flag it?", options: ["Rewrite", "Flag"], target: "comment:c_1", source: "tool", status: "pending", createdAt: ts };
  const answered: ApprovalRequest = { ...open, id: "a_2", status: "answered", answer: { by: { kind: "human", id: "u_1", name: "Sam" }, choice: "Rewrite", at: ts } } as ApprovalRequest;
  const out = html(fakeClient({ approvals: [open, answered] }), h(Questions, { target: "comment:c_1" }));
  assert.match(out, /Agent asks.*Rewrite §7 or flag it\?.*>Rewrite<\/button>.*>Flag<\/button>/);
  assert.match(out, /Agent asked.*<strong>Sam:<\/strong> Rewrite/);
});

test("Proposals: pending ones first with Accept and Reject, then calls applied directly, then a few decided ones", () => {
  const view = (id: string, status: ToolCallView["status"], extra: Partial<ToolCallView> = {}): ToolCallView => ({ id, run: "r_1", tool: "propose_edit", input: { label: id }, status, ...extra });
  const calls = [
    view("p_old1", "applied", { proposal: { ...proposal, id: "p_old1", status: "applied" } }),
    view("p_old2", "rejected", { proposal: { ...proposal, id: "p_old2", status: "rejected" } }),
    view("r_1#4", "executed", { reason: "You asked for a direct edit." }),
    view("p_new", "pending", { proposal }),
  ];
  const out = html(
    fakeClient({ calls }),
    h(Proposals, { target: "doc:contract", tool: "propose_edit", settled: 1, render: (call: ToolCallView) => h("span", { "data-change": "" }, (call.input as { label: string }).label) }),
  );
  const order = [...out.matchAll(/data-change="">([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(order, ["p_new", "r_1#4", "p_old2"]); // settled: 1 keeps only the latest decided one
  assert.match(out, /data-agentos-proposal="p_new".*Suggested change.*>Accept<\/button>.*>Reject<\/button>/);
  assert.match(out, /Applied directly.*You asked for a direct edit\./);
});

test("a failed load shows where it failed, with the error's fix", () => {
  const out = html(fakeClient({ error: new Error("agentos: target must be an artifact reference") }), h(AgentStatus, { about: "comment:c_1" }));
  assert.match(out, /role="alert">The agent&#x27;s status could not be loaded: agentos: target must be an artifact reference/);
});
