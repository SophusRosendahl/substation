# 2. Let it act, within limits

The agent now does tickets. Sam's next worry is the obvious one: what stops it from deleting a file somebody still needs? Sam wants the agent to write on its own, and to leave deleting to a person.

In this tutorial you add that rule yourself. It is one line on the server and one on the page.

## Before

With `npm run dev:tickets` running, open **Write the release notes for v2.4** and comment:

```
@agent delete feedback.md
```

On **Agent's files**, `feedback.md` is gone. Nothing stood in the way.

## Add the rule

Every tool has a policy, and the engine checks it on every call. In [`agent/tools.ts`](../../examples/tickets/agent/tools.ts), `delete_file` says `policy: "auto"`. Make deleting a person's call:

```ts
export const deleteFileTool = defineTool({
  name: "delete_file",
  // …
  policy: { decision: "propose", reason: "Deleting a file needs a person's approval." },
  execute: ({ name }) => (deleteFile(name), { deleted: name }),
});
```

(`policy: "propose"` works too; the object adds the reason the agent is given.) Then show what is waiting. In [`src/Files.tsx`](../../examples/tickets/src/Files.tsx), import `Proposals` from `@substation-ai/react` and put it above the file's text:

```tsx
<Proposals target={`file:${file.name}`} direct={false} render={() => <>Delete {file.name}</>} />
```

For its default look, add `import "@substation-ai/react/styles.css";` to `src/main.tsx`.

## After

The server restarted when you saved, with fresh tickets and files. Comment the same thing on the same ticket.

The file stays. On **Agent's files**, `feedback.md` shows a card: **Delete feedback.md**, with **Accept** and **Reject**. The agent comments that deleting is yours to approve. Press **Accept** and the file is gone.

## How it works

A policy answers with one of three decisions:

| Decision | What happens |
| --- | --- |
| `auto` | The change is made at once. |
| `propose` | The change is kept as a proposal. `execute` runs only when a person accepts it. |
| `deny` | The call is refused, and the agent is told why. |

The agent is not trusted to follow this. The engine sits between the agent and `execute`, whichever harness or model runs the agent. The agent is told the outcome ("proposed, waiting for approval") and carries on, so it can tell the person what is waiting.

A policy can also be a function of the call and your data. `update_ticket` already has one: the agent moves only tickets it owns, and gives none away. Comment `@agent close this` on a ticket Sam owns, and the engine refuses the move and tells the agent why.

## Your turn

- **Tighten it.** Change `"propose"` to `"deny"` and ask the agent to delete a file again. No card appears. The reason reaches the agent, which says it may not delete files.
- **Loosen it.** Let the agent delete only the files it created: a policy is a function, so it can check who wrote the file.

Next: [When it needs to ask](03-ask-first.md).
