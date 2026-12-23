# Brief: requests, surfaces and where the work goes

**Status: draft for discussion. Not binding** until it is agreed and listed under "Design briefs" in AGENTS.md. Nothing here is built yet. Where it changes a decision in `BRIEF.md` or `BRIEF-agent-interface.md`, it says so.

## Why

A person asks the agent for something from one place: a comment on §7, a chat message. But the request often reaches further than that place, and is often several things at once:

- "Update this here and make the rest of the document consistent."
- "Update this here and make sure the Order Form is consistent."
- "Is 2× standard? If not, fix it."

Today the agent is told too little to handle that (no location beyond a block id, no names in the thread, nothing about pending suggestions or what it may change), and its instructions are a decision tree by intent (question → reply, change → edit, ambiguous → ask) that cannot express extent or a request with several parts. And the demo has one surface (comments); it should also have chat, with the agent choosing where to talk.

## Terms

- **Request:** what a person asked, in one or more input events of a run.
- **Origin:** where it was asked: a comment thread, a chat. The person follows the work there.
- **Location:** the exact place a request points at, from the container down to the spot (below).
- **Extent:** everything the request asks to change or answer. Decided by the agent from the request, not by the location.
- **Scope:** what this run may change and read at all. Decided upstream, once per run (below).
- **Effect:** one change the run made or proposed, on one artifact, with its outcome.
- **Audience:** the people who see a surface. A comment thread is seen by everyone who works on the document; a chat is seen by one person.

## 1. Four questions for every request

1. **Origin: where was it asked?** The report and any question back go there, on whatever surface it was.
2. **Extent: what has to change or be answered?** The agent works it out from the request. The location says where the person is pointing; it does not limit the request. A request can have several parts in several places.
3. **Effects: where does each change show?** On the artifact it changes, under that artifact's policy, never pasted into a conversation (`BRIEF.md`: "tool calls appear where they act"). An edit to another document is a suggestion in that document, with a link back to the request it came from.
4. **Audience: who should see the talk?** Talk the document's people should see (why a clause changed, a note on a passage, a decision) goes on the document. Talk only for the requester (a personal summary, an overview across documents with different audiences) goes to chat. A comment does not move to chat unless its answer is not for the document's people, or the person asks.

## 2. Access and policy are separate layers

| | Access | Policy |
|---|---|---|
| Question | What may this run touch at all? | How is this one change handled? |
| Decided | Upstream, once, when the run is created | Per call (unchanged) |
| By | The app's own permissions for the person the agent acts for, through the interaction | The app's rules (approval rules, as the `propose_edit` policy) |
| Result | The run's scope: what it may change, what it may read | `auto`, `propose` or `deny` for this call |

- **The interaction declares access:** `access: (run) => Scope`, where `Scope = { change: ArtifactRef[]; read: ArtifactRef[] }`, read from the app's permission data for `run.actor.onBehalfOf`. Typically: the documents this person can edit that the request could touch (the commented document and its related documents), and what they can read.
- **The engine computes it once** when the run is created, stores it on the run (`Run.scope`) and in the run's detail, so the audit shows what the agent was allowed to touch. A continuation run computes it again.
- **The engine tells the agent** in a `## Scope` section it words itself (AGENTS.md rule 14), so the agent plans with it instead of discovering it by trial.
- **The engine enforces it.** Before any policy, it computes the action's `target(input)`; a target outside `scope.change` (or `scope.read` for a read-only action) is refused (`status: "denied"`) with a reason that names the scope. Policy only ever runs inside the scope and never decides access.
- This extends `BRIEF-agent-interface.md` §2 ("the run is the unit of permission") with what the run may touch.

## 3. Location: one shape for "where", in any format

```ts
interface Location {
  artifact: ArtifactRef;  // doc:contract, sheet:pricing
  path: LocationStep[];   // from the container down to the spot
  quote?: string;         // the exact selected text or value, when there is one
}
interface LocationStep {
  kind: string;           // folder, document, section, paragraph, line, sheet, cell, range, slide, shape, page, frame, layer
  id?: string;            // the app's stable id (s7, C14), when there is one
  label: string;          // what a person reads ("§7 Limitation of Liability", "Discounts")
}
```

The engine renders it the same way everywhere (`describeLocation`):

| Format | Rendered |
|---|---|
| Text document | `Legal › Customers › Northwind › Master Services Agreement (doc:contract) › §7 Limitation of Liability [s7] › paragraph 1 · "two (2) times"` |
| Markdown, code | `repo › src › billing.ts (file:billing) › lines 40–52 · "const cap = 2"` |
| Spreadsheet | `Finance › Pricing 2027 (sheet:pricing) › tab Discounts › C14 · 15% (=B14*0.1)` |
| Slides | `Sales › Q1 deck (deck:q1) › slide 4 "Pricing" › shape "Price table"` |
| PDF | `Contracts › Signed MSA.pdf (pdf:msa) › page 3 · "two (2) times"` |

- **A line only where the format has lines** (code, markdown, plain text). In a rich-text document lines move with page width; the stable unit is the paragraph.
- **For orientation only.** Edits still target exact quotes (AGENTS.md rule 8); positions go out of date.
- **Where it comes from:** the app stores each anchor (a comment's selection) as a `Location`. Events still carry references only (`meta` is small scalars): the location reaches the prompt through the interaction's `where` (§4), not the event.
- **The UI uses the same `Location`** to jump to the spot from a reply, a suggestion or the run's effects.

## 4. What the agent is told about a comment

| Section | Written by | Contents |
|---|---|---|
| Opening | engine | Acting for: the person's name and role. Report progress, what results mean, finish. |
| `## Scope` | engine, from `Run.scope` | May change: … May read: … |
| `## Where` | engine, from the interaction's `where` | The surface (comment thread, chat), who asked and when, the location rendered as above, including the document's path. |
| `## Instructions` | app | Obligations (§5), not routes. |
| `## Asking the user` | engine | How to ask on this harness (unchanged). |
| `## Context` | app resolvers | The thread: the last N comments (default 10) with names and times, then "K earlier comments not shown; open them with read_thread". The document: full text with block ids, rendered as readable text, not JSON. Other open threads on the document: a list of location and first line. Pending suggestions on the document: location, quote, author, so the agent does not edit over them. Related documents: a list to open with `read_document`. |
| User message | engine | The input events, one line each (unchanged). |

- **The interaction gains `where: (ctx) => Location`**: the place the request points at. The engine renders it; apps do not word it.
- **Not told, on purpose:** the comment's mode (`suggest` or `edit`) and the approval rules. Policy decides; the result says what happened and why.
- **Budget:** the thread and the document keep their `maxChars` cuts (default 12 000 characters); lists of threads and suggestions are cut first.

## 5. Obligations, not routes

An interaction's instructions stop routing by intent. They state what every run owes:

1. **Work out everything the request asks.** It may be several parts and several places: this passage, the rest of the document, other documents.
2. **Do every part your scope allows.** Each change goes where it acts: one `propose_edit` call per document, with every change to that document.
3. **For parts you cannot do** (outside your scope, or unclear): say what should happen and who can do it, or ask.
4. **Report once, at the origin, covering every part.** For each change: where, and what happened (applied, proposed, refused). If you must ask before you can do anything, the question is your report; if you could do some parts, do them, then ask about the rest.

- This replaces "Instructions route by intent first" in AGENTS.md ("Adding an interaction", step 5).
- **Guardrails, since the agent decides the extent:** access bounds what it can reach; policy judges every change (an app may decide, for example, that changes outside the commented document are always proposals); and the effects ledger below shows what really happened.

## 6. The effects ledger

- The engine already records every tool call and its outcome in the run's detail. It exposes the run's **effects**: each change applied or proposed, with its target, location where known, outcome and proposal id. React v1 derives them from the run's detail in the browser (`runEffects`, `useRunEffects` in `@substation/react`); an engine route (`GET /runs/:id/effects`) waits until another consumer needs it.
- The UI shows them under the agent's report: "§7 applied · §12 proposed · Order Form §3 proposed". The report is the agent's explanation; the ledger is the engine's record. A person sees the truth even when the report leaves something out.
- **Provenance:** every proposal has `run`, and every run has `about` (the comment or chat message that started it). The UI shows "requested by Sam from a comment on Master Services Agreement §7" on a suggestion in another document.

## 7. Consistency across documents

- **Not atomic.** One run's changes to two documents are separate calls with separate outcomes; one can apply while the other waits for approval or is rejected.
- The UI shows one run's proposals as a set ("1 of 2 changes for Sam's request") with **approve all** where one person may approve every one of them.
- The report says plainly what is still pending. The staleness `check` (rule 8) still catches text that changed before approval.

## 8. Chat as a second surface

- **A chat is an artifact:** one assistant conversation per person, `chat:<userId>`, docked on every page. Each message the person sends is recorded as `chat_message.created` with `meta.target = chat:<userId>` and `meta.page` = the artifact they are looking at.
- **Interaction `chat.message`:** triggers on every chat message, groups by chat (one run per conversation at a time; messages typed while the agent works reach it in the same run through mid-run input). `where` is the page the person is on; access as in §2.
- **Tools on both surfaces:** `send_chat_message`, `comment_on_text` (starts a thread on a quote), `reply_to_thread`, `read_thread`, `propose_edit`, `read_document`. The comment interaction gains `send_chat_message` to the requester.
- **Questions back** go to the origin: `request_approval` with `target: chat:<userId>` or `thread:<id>`. The chat panel shows questions with answer buttons, as threads do.
- This settles `BRIEF-agent-interface.md` §2's "a future surface without a triggering event (chat …) starts a run first": a chat message is an event, so chat needs no special path.

## 9. UI connectors: React first

An agent's work should show where it acts (`BRIEF.md`), but today each app wires that up by hand: the demo has about 300 lines of agent UI (suggestion cards, run timeline, agent status, question buttons). A connector does it once.

- **Layers.** `SubstationBrowserClient` (`@substation/react/client`) is plain TypeScript: the event stream, runs, proposals, approvals, approve, reject, answer, cancel. A connector is a thin binding over it for one UI framework, plus components. React is the first; Vue, Svelte and others later reuse the same client and add only their bindings and components.
- **What every connector covers:**
  1. **Location both ways:** a click on a link calls the app's `onNavigate(location)`, so the app scrolls to the spot. The connector never needs the app's router or editor.
  2. **Proposals in place**, with accept and reject wired to the engine. The app renders the change itself (a text diff, a cell), because only it knows its format.
  3. **Live activity:** whether the agent is working on an artifact, its progress line and where.
  4. **Questions in place**, with option buttons or a free-text answer.
  5. **The run's effects** (§6), each with its outcome and a link to its place.
- **React v1 (`@substation/react`).** The hooks it has stay (`useProposals`, `useApprovals`, `useRunStatus`, `useRun`, `useToolCall`, `useSubstationEvents`) and it gains:
  - components: `<AgentStatus about>`, `<RunSteps runId>`, `<Proposals target render>`, `<Questions target>`, `<RunEffects runId>`;
  - hooks: `useRunEffects(runId)`, `useToolCalls(name, target)`; `useAgentActivity(target)` waits for a way to list runs by where they act, not only by what they are about;
  - `onNavigate({ artifact, proposal })` on `SubstationProvider`, which becomes `onNavigate(location)` with §3.
  - an action's `label(input)` (`defineAction`) words its effects ("2 edits to the contract"); the engine records it with the call, so every UI shows the same words;
  - `TextDocument` (blocks with tracked changes and highlights; a selection becomes a block and quote), `TextChange`, `MentionText` and `MentionTextarea`.
- **Headless by default.** Components ship a plain default look styled through `data-*` attributes and CSS variables, so an app with Tailwind or shadcn restyles them; an app that wants full control keeps using the hooks.
- **Text without a library:** `TextDocument` covers text that people read, select and comment on. **Later: connectors for standard libraries** of an artifact kind, for apps that edit (TipTap for text, a spreadsheet grid), built on the React layer: they map the library's selection to a `Location` and back, and draw proposals as the library's own suggestions.

## 10. Demo scenarios (mocked model, e2e on all four harnesses)

1. **Rest of the document.** Comment on §7: "Make the cap 2× fees here and keep the rest of the document consistent." One call with edits to §7 and §12; one report in the thread listing both with outcomes; the ledger shows both.
2. **Another document, in scope.** Comment on §7: "… and make sure the Order Form is consistent." Two calls, two documents, possibly different outcomes; the Order Form suggestion shows where it came from.
3. **Another document, out of scope.** The same, but Sam cannot edit the Order Form. §7 only; the report says what the Order Form needs and who can change it.
4. **Two parts in one request.** "Is 2× standard? If not, fix it." An answer and an edit, in one report.
5. **Chat overview.** "What's risky in this contract?" in chat. A short overview in chat (for the requester) and a comment on §7 and on §12 (for the document's people), linked from the chat.
6. **Chat question back.** An ambiguous chat request: the question shows in chat with options; the click continues the work.
7. **A pending suggestion.** §7 already has an open suggestion. The agent sees it, does not edit over it, and says so.

Demo data this needs: a folder path per document, an Order Form that repeats the cap, document access per person, and chat.

## 11. What changes when this is agreed

- `packages/core`: `Location` and `describeLocation`; `Run.scope`; interaction `access` and `where`; `## Scope` and `## Where` in `compilePrompt`.
- `packages/engine`: compute and store the scope at run creation; refuse targets outside it before policy; the effects route.
- `packages/react`: the components, hooks and `onNavigate` in §9.
- `BRIEF-agent-interface.md` §2 (scope) and §3 (`## Where`, thread history, surroundings); AGENTS.md "Adding an interaction" step 5 (obligations); `docs/guide.md`.
- The demo: anchors stored as `Location`, the resolvers in §4, the new instructions, the chat panel, its agent UI rebuilt on the React connector (removing its hand-written agent components), and the scenarios in §10.

## Open questions

1. **Scope for large apps.** Lists of refs are easy to store, show and audit, but an app with thousands of documents cannot list them all. Narrow to what the request could touch (the document and its related ones), or allow a type wildcard (`doc:*`) with a check function?
2. **How much history.** The last 10 comments of the thread, or a character budget? Other threads as a list only, or the most recent few in full?
3. **`where` as an interaction field or a resolver convention.** A field gives one rendering for every app; a resolver keeps the interaction smaller.
4. **Approve all across documents.** Only when one person may approve each change, or also when the approvers differ (each sees their part)?
