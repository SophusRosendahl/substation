/**
 * The React connector's components and `runEffects`, rendered to HTML with
 * react-dom/server against a fake client (no browser, no engine).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ApprovalRequest, Proposal, RunDetailEntry, RunView } from "@substation-ai/core";
import { SubstationProvider, AgentStatus, CommentPane, useAgentic, useSubstation, type Agentic, type PersonChange, MentionText, editsOf, Proposals, Questions, RunEffects, runEffects, TextDocument, type SubstationBrowserClient, type ToolCallView } from "../dist/index.js";

const ts = "2026-12-17T10:00:00.000Z";
const loaded = <T>(data: T) => ({ data, loading: false, error: undefined });

const detail: RunDetailEntry[] = [
  { kind: "prompt", ts, system: "s", user: "u", tools: ["read_document", "propose_edit"] },
  { kind: "tool_call", ts, tool: "read_document", input: { docId: "playbook" }, result: { status: "executed", output: {}, text: "" }, readOnly: true },
  { kind: "tool_call", ts, tool: "propose_edit", input: { docId: "contract" }, target: "doc:contract", label: "2 edits to the contract", result: { status: "proposed", proposalId: "p_1", reason: "Rule for §7: edits need approval.", text: "" } },
  { kind: "tool_call", ts, tool: "propose_edit", input: { docId: "contract" }, target: "doc:contract", result: { status: "denied", reason: "Rule for §12: edits are not allowed.", text: "" } },
  { kind: "tool_call", ts, tool: "reply_to_thread", input: { body: "Done" }, target: "thread:c_1", result: { status: "executed", output: {}, text: "" } },
  { kind: "tool_call", ts, tool: "reply_to_thread", input: {}, result: { status: "error", message: "bad", text: "" } },
  { kind: "tool_call", ts, tool: "finish", input: { outcome: "done", summary: "ok" }, result: { status: "executed", output: {}, text: "" } },
];

function run(status: RunView["status"], extra: Partial<RunView> = {}): RunView {
  return { id: "r_1", interaction: "comment.mention", status, about: "comment:c_1", group: "thread:c_1", actor: { kind: "agent", id: "agent" }, inputs: [1], createdAt: ts, ...extra } as RunView;
}

const proposal: Proposal = { id: "p_1", run: "r_1", tool: "propose_edit", input: { docId: "contract" }, target: "doc:contract", status: "pending", createdAt: ts };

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
  } as unknown as SubstationBrowserClient;
}

const html = (client: SubstationBrowserClient, node: ReactNode, onNavigate?: () => void) =>
  renderToStaticMarkup(h(SubstationProvider, { client, children: node, ...(onNavigate ? { onNavigate } : {}) }));

test("runEffects keeps the app's changes: applied, proposed and refused, not reads, errors or built-in tools", () => {
  const effects = runEffects("r_1", detail);
  assert.deepEqual(
    effects.map((e) => [e.id, e.label, e.outcome, e.target, e.proposal]),
    [
      // The tool's label when the engine recorded one, else the tool and its target.
      ["r_1#2", "2 edits to the contract", "proposed", "doc:contract", "p_1"],
      ["r_1#3", "propose_edit on doc:contract", "refused", "doc:contract", undefined],
      ["r_1#4", "reply_to_thread on thread:c_1", "applied", "thread:c_1", undefined],
    ],
  );
  assert.equal(effects[1]!.reason, "Rule for §12: edits are not allowed.");
});

test("AgentStatus shows the progress line while the agent works, and no effects yet", () => {
  const out = html(fakeClient({ runs: [run("running", { progress: "Reading the playbook…" })], detail }), h(AgentStatus, { about: "comment:c_1" }));
  assert.match(out, /data-status="running" role="status"/);
  assert.match(out, /Agent is working.*Reading the playbook…/);
  assert.doesNotMatch(out, /data-substation="effects"/);
});

test("AgentStatus shows the outcome and the run's effects, with the proposal's live status", () => {
  const client = fakeClient({ runs: [run("done")], detail, proposals: [proposal] });
  const out = html(client, h(AgentStatus, { about: "comment:c_1" }));
  assert.match(out, /data-tone="success">done</);
  assert.match(out, /2 edits to the contract.*waiting for approval/);
  assert.match(out, /data-outcome="refused".*refused.*Rule for §12: edits are not allowed\./);
  // Without onNavigate the places are plain text; with it they are links.
  assert.doesNotMatch(out, /data-substation="link"/);
  assert.match(html(client, h(RunEffects, { runId: "r_1" }), () => {}), /<button type="button" data-substation="link">2 edits to the contract<\/button>/);
});

test("AgentStatus says why a run stopped, and waits visibly for an answer", () => {
  assert.match(html(fakeClient({ runs: [run("failed", { summary: "The model was unreachable." })] }), h(AgentStatus, { about: "comment:c_1" })), /failed<\/span><span data-substation="summary">The model was unreachable\./);
  // The question is shown with the status, at the same place.
  const question: ApprovalRequest = { id: "a_1", run: "r_1", question: "Rewrite §7 or flag it?", options: ["Rewrite", "Flag"], target: "comment:c_1", source: "tool", status: "pending", createdAt: ts };
  assert.match(html(fakeClient({ runs: [run("awaiting_approval")], approvals: [question] }), h(AgentStatus, { about: "comment:c_1" })), /Rewrite §7 or flag it\?.*Waiting for your answer/);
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
  assert.match(out, /data-substation-proposal="p_new".*Suggested change.*>Accept<\/button>.*>Reject<\/button>/);
  assert.match(out, /Applied directly.*You asked for a direct edit\./);
});

test("a failed load shows where it failed, with the error's fix", () => {
  const out = html(fakeClient({ error: new Error("substation: target must be an artifact reference") }), h(AgentStatus, { about: "comment:c_1" }));
  assert.match(out, /role="alert">The agent&#x27;s status could not be loaded: substation: target must be an artifact reference/);
});

test("TextDocument shows pending edits as tracked changes and highlights over the real text", () => {
  const blocks = [{ id: "s1", text: "Fees are due in 30 days." }, { id: "s7", text: "Liability is capped at 2x fees." }];
  const out = html(
    fakeClient({}),
    h(TextDocument, { blocks, suggestions: [{ proposal: "p_1", find: "2x fees", replace: "12 months' fees" }], highlights: [{ block: "s7", quote: "capped at 2x" }] }),
  );
  assert.match(out, /<p data-substation-block="s1"><span>Fees are due in 30 days\.<\/span><\/p>/);
  // The highlight and the edit overlap on "2x": that piece is both marked and deleted; the insertion follows the deletion.
  assert.match(out, /<mark data-substation="highlight">capped at <\/mark>.*<del data-substation-proposal-mark="p_1"><mark data-substation="highlight">2x<\/mark><\/del>.*<del data-substation-proposal-mark="p_1"> fees<\/del><\/span><ins data-substation="inserted">12 months&#x27; fees<\/ins><span>\.<\/span>/);
});

test("MentionText marks @agent only as a word of its own", () => {
  const out = html(fakeClient({}), h(MentionText, { text: "@agent mail ops@agent.example.com" }));
  assert.match(out, /<span data-substation="mention">@agent<\/span> mail ops@agent\.example\.com/);
});

test("useAgentic: a save runs as before, then is recorded as the item's change, tagged when it mentions @agent", async () => {
  const recorded: PersonChange[] = [];
  const client = Object.assign(fakeClient({ runs: [run("running", { progress: "Reading the ticket" })], proposals: [proposal, { ...proposal, id: "p_2", status: "approved" }] }), {
    record: async (change: PersonChange) => void recorded.push(change),
  });
  const saved: string[] = [];
  let agent: Agentic<{ commented: (body: string) => Promise<{ id: string }>; closed: () => void }> | undefined;
  function Ticket() {
    agent = useAgentic("ticket:t_1", { commented: async (body: string) => (saved.push(body), { id: "c_9" }), closed: () => undefined });
    return null;
  }
  html(client, h(Ticket));
  assert.equal(agent!.run?.progress, "Reading the ticket");
  assert.equal(agent!.active, true);
  assert.deepEqual(agent!.suggestions.map((p) => p.id), ["p_1"]);

  assert.deepEqual(await agent!.commented("@agent can you take this?"), { id: "c_9" });
  await agent!.closed();
  assert.deepEqual(saved, ["@agent can you take this?"]);
  assert.deepEqual(recorded, [
    { artifact: "ticket:t_1", change: "commented", meta: { mentionsAgent: true }, ref: "c_9" },
    { artifact: "ticket:t_1", change: "closed" },
  ]);
});

test("useAgentic: a change named like a field it returns says what to rename", () => {
  function Bad() {
    useAgentic("ticket:t_1", { questions: () => undefined });
    return null;
  }
  assert.throws(() => html(fakeClient({}), h(Bad)), /clashes with a field.*Name the change for what happened/);
});

test("editsOf reads a list of edits, one edit, and nothing else", () => {
  const edit = { find: "two", replace: "one" };
  assert.deepEqual(editsOf({ edits: [edit] }), [edit]);
  assert.deepEqual(editsOf(edit), [edit]);
  assert.deepEqual([editsOf({ body: "Hi" }), editsOf(undefined)], [[], []]);
});

test("without a provider the hooks work, and the person is You", () => {
  let who: string | undefined;
  const Page = () => ((who = useSubstation().user.name), useAgentic("contract:1").active ? "busy" : "idle");
  assert.equal(renderToStaticMarkup(h(Page)), "idle");
  assert.equal(who, "You");
});

test("CommentPane shows a form and the app's comments, with @agent marked", () => {
  const out = html(fakeClient({}), h(CommentPane, { comments: [{ author: "Sam", text: "@agent fix this" }, { author: "Agent", text: "Done" }], onComment: () => {} }));
  for (const part of ["<textarea", "<b>Sam</b>", "fix this", "<b>Agent</b>", "Done"]) assert.ok(out.includes(part), part);
  assert.equal(out.match(/data-substation="comment"/g)!.length, 2);
  assert.equal(out.match(/data-substation="mention"/g)!.length, 1);
});

test("AgentStatus shows what the agent said when a finished run changed nothing", () => {
  const done = [run("done", { summary: "I only know the cases in agent/intent.yaml." })];
  assert.match(html(fakeClient({ runs: done }), h(AgentStatus, { about: "comment:c_1" })), /I only know the cases/);
  assert.doesNotMatch(html(fakeClient({ runs: done, detail }), h(AgentStatus, { about: "comment:c_1" })), /I only know the cases/);
});
