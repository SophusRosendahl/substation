# Templates

Ready-made parts that many agent apps need. You give a template your data and your functions, and it never keeps the data. Use one where it fits, and your own parts everywhere else.

There are two kinds: **components** for the page (`@substation-ai/react`), and **kits** for the agent (`@substation-ai/kits`).

## For the page

```tsx
<AgentStatus about={`thread:${threadId}`} />        {/* working, waiting for an answer, or the outcome, with steps and effects */}
<Questions target={`thread:${threadId}`} />         {/* the agent's open questions, with option buttons or a text box */}
<Proposals target={`doc:${docId}`} tool="propose_edit" render={(call) => <Diff input={call.input} />} />
<RunEffects runId={runId} />                        {/* what a run changed: applied, proposed or refused, each linking to its place */}
<RunSteps runId={runId} />                          {/* the run's prompt and tool calls */}
<TextDocument blocks={doc.blocks} suggestions={useTextSuggestions(`doc:${docId}`)} highlights={anchors} onSelect={setSelection} />  {/* text with the agent's pending edits as tracked changes; a selection becomes { block, quote } */}
<EditProposals target={`doc:${docId}`} />           {/* Proposals for propose_edit, each edit a tracked change; `tool` for your own tool that takes { find, replace } */}
<CommentPane comments={ticket.comments} onComment={agent.commented} />  {/* a form and the comments ({ author, text }), for any item; your app keeps them */}
<MentionTextarea value={body} onChange={…} />       {/* @agent marked as you type; Ctrl+Enter sends the form */}
<MentionText text={c.body} about={`comment:${c.id}`} />  {/* posted text; with about, the agent's status when it tags the agent */}
```

`AgentStatus` includes the agent's questions at `about`; use `Questions` for questions the agent put elsewhere. `MentionText` shows it under text that tags the agent, by `mentionsAgent(text)`, the rule your server uses for `meta.mentionsAgent`. Your app's own screens (lists, forms, settings) stay yours.

The components have a simple look of their own. Change it with the `--substation-*` CSS variables and the `data-substation` attributes, or use the [hooks](guide.md#setting-up-the-page) and draw everything yourself.

A run's changes read as their tool's `label`: `` defineTool({ ..., label: ({ edits }) => `${edits.length} edits` }) ``. Without one they read as the tool and its target.

## For the agent

A kit is the agent's side of an item most apps have: what the agent reads, its tools with their policies, and what wakes it. You pass it a store, which is a few plain functions over your database, and list its parts in your own interactions.

| Kit | Tools | Resolvers | Also |
| --- | --- | --- | --- |
| `textDocuments(store, { docOf, rules, fallback })` | `read_document`, `propose_edit` (exact quotes, every problem reported at once, stale on approval when the text moved) | `document`, `related` | `policy`: your users' rules per document or section; `fallback` decides edits no rule covers |
| `commentThreads(store, { documents })` | `reply_to_thread` (only in the run's own thread) | `thread` | `trigger` (@agent, grouped by thread), `instructions`, `post` (a person's comment: checked, stored, recorded), `docOf` |
| `workflowSteps(store, { steps, people, signOff })` | `set_field` (one field, with its source; null when the request does not say), `submit_step` (to people for sign-off; refused until every field is set and the step's `ready` passes) | `step` | `trigger(name)` and `instructions(name)` per step, `own` / `saveData` / `flowOf` for your own step tools, `start` / `comment` / `approve` (people's changes: stored, recorded), `pending` |

```ts
// agent/tools.ts
export const comments = commentThreads(db.comments, { documents: db.documents });
export const docs = textDocuments(db.documents, { docOf: comments.docOf, rules: (docId) => db.rulesFor(docId) });

// server: a person's comment goes through the kit's door, which records the event that starts the run
await comments.post(station, input, user);
```

### Work in steps

`workflowSteps` hands one step at a time to the agent. The people `signOff(step, flow)` names approve it, and only then does the next step start. The [quotes example](../examples/quotes) uses all of this:

- **A sign-off is a person's change,** not a proposal.
- **A comment hands the step back.** When someone tags @agent on a step in review, the agent works on it again with the comment as the request. If people only talk to the agent there, pass `{ toAgent: true }` to `comment`, so nobody has to tag it.
- **Your own tools in a step.** For work beyond filling in fields, write a tool: check the run's step with `own(stepId, run)` in its `check`, store its output with `saveData`, and give it `within: flowOf` so the page hears about it. See `set_menu` and `make_pdf` in [`agent/tools.ts`](../examples/quotes/agent/tools.ts).
- **On the page,** `AgentFields` shows the fields live: which one the agent is working on, which it set last, and which are missing.

### Changing what a kit does

- **Who decides on an edit:** `rules` in `textDocuments` are your users' rules. `fallback(ctx, edit)` returns `{ decision: "auto" | "propose", reason? }` for an edit no rule covers, such as `auto` for one that only changes spaces.
- **What the agent is told:** a kit's `instructions` are a default. Pass your own text to the interaction instead.
- **Anything else:** write the tool with `defineTool`. There is no other way to extend a kit.
