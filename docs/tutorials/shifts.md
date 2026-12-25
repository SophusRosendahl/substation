# A shift schedule you run with an agent

Sam manages a café. The week's schedule is a grid: people down the side, days across, a block for every shift. Sam's Monday goes into keeping it true: someone calls in sick, someone wants to swap, and every fix has to respect who can do what and how many hours they already have.

An agent that answers in text cannot help here. "Jonas could cover Thursday" is advice; Sam still has to go and move the block. This tutorial gives the agent the grid itself.

## See it

```bash
npm run dev:shifts        # http://localhost:5173
```

**1. Tell it what happened.** In the chat on the right, write:

```
Maria is out Thursday, cover her shift
```

Maria's Thursday turns hatched. Her morning shift moves to Jonas's row. The agent replies with what it did. Below the chat is every call it made: `set_time_off`, `find_available`, `assign_shift`, `reply_in_chat`, each marked *applied* or *read*.

**2. Ask for something it may not do alone.** Click Jonas's Tuesday evening shift and add a note:

```
@agent find someone to swap
```

Nothing moves. A dashed shift appears in Aisha's row with **Accept** and **Reject**, and Jonas's block fades. Jonas can work that shift, so taking it from him is Sam's decision. Press **Accept** and it moves.

**3. Ask for something nobody may do.** Click the open Saturday evening shift and add a note:

```
@agent give this one to Lena anyway
```

The shift stays open. The agent's note says Lena would be at 40 hours, over her 32, and names who could take it.

No API key is involved so far: a mocked model plays the agent and knows these three requests. The grid, the tools and the three decisions are real.

## How it works

### The page says what people do

The page had three saves: send a chat message, add a note to a shift, assign a shift. One hook wraps them ([`src/App.tsx`](../../examples/shifts/src/App.tsx)):

```tsx
const agent = useAgentic(
  "schedule:week",
  {
    messaged: (body: string) => api.message(body),
    noted: (shiftId: string, body: string) => api.note(shiftId, body),
    assigned: (shiftId: string, person: string | null) => api.assign(shiftId, person),
  },
  { onChange: reload },
);
```

Each save runs as before, then lands in the event log as a change to the week. `onChange` fires when anyone changes the week, the agent included, so the grid redraws. That is the whole input side.

### The tools are the app's own functions

The agent gets no special access. Each tool wraps a function the API already uses ([`agent/tools.ts`](../../examples/shifts/agent/tools.ts)):

```ts
export const findAvailable = defineTool({
  name: "find_available",
  description: "List who can take a shift: people with the role who are not off, not already working that day, and under their weekly hours. …",
  input: z.object({ shiftId }),
  target: () => "schedule:week",
  policy: "auto",
  readOnly: true,
  execute: ({ shiftId }) => available(getShift(shiftId)),
});
```

### One policy makes the three outcomes

What you saw in steps 1 to 3 is one function. The engine runs it on every `assign_shift` call, whichever model or harness the agent runs on:

```ts
policy: ({ shiftId, person }) => {
  const shift = getShift(shiftId);
  // A hard rule: nobody takes a shift they cannot work.
  const problem = person ? whyNot(shift, person) : undefined;
  if (problem) return { decision: "deny", reason: `${problem} Leave the shift as it is and say who could take it instead (find_available lists them).` };
  // Nobody loses a shift without the manager's say, unless they cannot work it anyway.
  const held = shift.person && shift.person !== person && !getPerson(shift.person).off.includes(shift.day);
  return held ? { decision: "propose", reason: `${shift.person} has this shift and can work it, so the manager decides.` } : { decision: "auto" };
},
```

| Decision | What happens | In the tutorial |
| --- | --- | --- |
| `auto` | The change is made at once | Covering Maria, who is off |
| `propose` | The change waits; it runs only when a person accepts | Taking Jonas's shift |
| `deny` | The call is refused, and the agent is told why | Lena over her hours |

`whyNot` is the café's rulebook, and it lives with the data. The API uses the same function when Sam assigns a shift by hand, so a person and the agent are held to the same rules.

### The agent's output is drawn by the app

A proposal is data: which shift, to whom. The page draws it where it belongs, as a dashed block in the grid ([`src/App.tsx`](../../examples/shifts/src/App.tsx), [`src/Week.tsx`](../../examples/shifts/src/Week.tsx)):

```tsx
const { proposals, approve, reject } = useProposals("schedule:week");
```

And the list of calls under the chat is one component:

```tsx
<RunSteps runId={agent.run.id} />
```

### Two ways in, one agent

The chat and the shift notes are two interactions over the same tools ([`agent/interactions.ts`](../../examples/shifts/agent/interactions.ts)). Every chat message wakes the agent; a note wakes it only when it tags `@agent`:

```ts
export const shiftNote = defineInteraction({
  name: "schedule.shift_note",
  trigger: { on: "schedule.noted", when: (e) => e.meta?.mentionsAgent === true, group },
  context: [request, schedule],
  instructions: "…",
  tools: [findAvailable, assignShiftTo, markTimeOff, noteOnShift],
});
```

## Your turn

- **Use a real model.** Copy `examples/shifts/.env.example` to `.env`, set `ANTHROPIC_API_KEY`, restart. Now ask what you like: "Tom wants Friday off, sort it out", "who is furthest under their hours?", "fill the open weekend shifts fairly". The policy holds whatever the model tries.
- **Change a rule.** In `whyNot`, allow two shifts on the same day. Or make the policy `propose` every change on a weekend.
- **Break it on purpose.** Assign a shift by hand to someone at their hours: the API refuses you for the same reason the agent got.

The parts in full: [`examples/shifts`](../../examples/shifts/README.md).
