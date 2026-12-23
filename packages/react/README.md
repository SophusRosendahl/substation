# @substation/react

Connects a page to the agent: records what people do, and shows what the agent does.

```tsx
import { SubstationBrowserClient, SubstationProvider, Proposals, Questions, useAgentic } from "@substation/react";
import "@substation/react/styles.css";

// Once, at the root: who is using the page.
<SubstationProvider client={new SubstationBrowserClient({ user: { kind: "human", id: "u_sam", name: "Sam" } })}>…</SubstationProvider>

// Per item: wrap the page's saves, named by what happens to the item.
const actions = useAgentic(`ticket:${id}`, { commented: (body: string) => api.comment(id, body) }, { onChange: refetch });

actions.commented("@agent take this one"); // saves as before, then records ticket:<id> commented
actions.run;                               // the agent's latest run on this item; actions.active while it works

<Proposals target={`ticket:${id}`} tool="update_ticket" render={(call) => <>…</>} /> // changes waiting for Accept or Reject
<Questions target={`ticket:${id}`} />                                                 // what the agent asks, with its options
```

## What is in it

| | File |
| --- | --- |
| `useAgentic`, and the hooks under it: `useRunStatus`, `useRun`, `useProposals`, `useApprovals`, `useToolCalls`, `useSubstationEvents` | `src/hooks.tsx` |
| `AgentStatus`, `RunSteps`, `RunEffects`, `Proposals`, `Questions` | `src/components.tsx` |
| `MentionTextarea`, `MentionText`: typing and showing `@agent` | `src/mention.tsx` |
| `TextDocument`, `EditProposals`: a text document with the agent's edits as tracked changes | `src/text.tsx` |
| `AgentFields`: form fields the agent fills in | `src/fields.tsx` |
| `SubstationBrowserClient`: the browser client, without React (`@substation/react/client`) | `src/client.ts` |
| The default look; set its CSS variables to your theme | `styles.css` |

Use the components for a ready UI, or the hooks to draw your own. In use: [`examples/tickets/src/TicketPage.tsx`](../../examples/tickets/src/TicketPage.tsx).
