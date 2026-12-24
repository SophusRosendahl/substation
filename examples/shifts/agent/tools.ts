/**
 * What the agent may do to the schedule. The engine checks each call against
 * the tool's policy, and each change goes through the same function a
 * person's change goes through (server/schedule.ts).
 */
import { defineTool } from "@substation-ai/engine";
import { z } from "zod";
import { addMessage, addNote, assignment, assignShift, available, getPerson, getShift, setTimeOff, timeOff, whyNot } from "../server/schedule.js";

const WEEK = "schedule:week";
const shiftId = z.string().describe("A shift's id from the schedule, e.g. thu_morning_counter.");
const title = (id: string) => id.replace(/_/g, " ");

export const findAvailable = defineTool({
  name: "find_available",
  description: "List who can take a shift: people with the role who are not off, not already working that day, and under their weekly hours. Fewest hours first. Call it before assign_shift.",
  input: z.object({ shiftId }),
  target: () => WEEK,
  label: ({ shiftId }) => `Looked for cover: ${title(shiftId)}`,
  policy: "auto",
  readOnly: true,
  execute: ({ shiftId }) => available(getShift(shiftId)),
});

export const assignShiftTo = defineTool({
  name: "assign_shift",
  description:
    "Give a shift to a person, or open it with person: null. An open shift, or one whose person is off that day, changes at once. Taking a shift from someone who can work it needs the manager's approval: say that it is waiting. A person who lacks the role, is off, already works that day or would go over their hours is refused.",
  input: assignment.extend({ shiftId }),
  target: () => WEEK,
  label: ({ shiftId, person }) => (person ? `${title(shiftId)} → ${person}` : `Opened ${title(shiftId)}`),
  // The café's rules, decided by the engine on every call, and again when the manager accepts a proposal.
  policy: ({ shiftId, person }) => {
    const shift = getShift(shiftId);
    // A hard rule: nobody takes a shift they cannot work. Refused, with the reason for the agent.
    const problem = person ? whyNot(shift, person) : undefined;
    if (problem) return { decision: "deny", reason: `${problem} Leave the shift as it is and say who could take it instead (find_available lists them).` };
    // Nobody loses a shift without the manager's say, unless they cannot work it anyway.
    const held = shift.person && shift.person !== person && !getPerson(shift.person).off.includes(shift.day);
    return held ? { decision: "propose", reason: `${shift.person} has this shift and can work it, so the manager decides.` } : { decision: "auto" };
  },
  execute: ({ shiftId, person }) => assignShift(shiftId, { person }),
});

export const markTimeOff = defineTool({
  name: "set_time_off",
  description: "Record that a person cannot work on a day. Their shifts that day stay theirs until you give them to someone else.",
  input: timeOff,
  target: () => WEEK,
  label: ({ person, day }) => `${person} is off on ${day}`,
  policy: "auto",
  execute: (input) => setTimeOff(input),
});

export const replyInChat = defineTool({
  name: "reply_in_chat",
  description: "Answer the manager in the chat: what you changed, what waits for their approval, and what you could not do.",
  input: z.object({ body: z.string().min(1).max(4000) }),
  target: () => WEEK,
  label: () => "Replied in the chat",
  policy: "auto",
  execute: ({ body }) => addMessage("Agent", body),
});

export const noteOnShift = defineTool({
  name: "note_on_shift",
  description: "Add a note to a shift: what you changed, what waits for approval, or why you could not do what was asked.",
  input: z.object({ shiftId, body: z.string().min(1).max(4000) }),
  target: () => WEEK,
  label: ({ shiftId }) => `Noted on ${title(shiftId)}`,
  policy: "auto",
  execute: ({ shiftId, body }) => addNote(shiftId, "Agent", body),
});
