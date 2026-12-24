/** What wakes the agent, what it reads first, and what it may do. Every export is registered (agent/os.ts). */
import { defineInteraction, defineResolver, type LogEvent } from "@substation-ai/engine";
import { findMessage, getSchedule } from "../server/schedule.js";
import { assignShiftTo, findAvailable, markTimeOff, noteOnShift, replyInChat } from "./tools.js";

/** What the person asked: the chat message or the shift's note that started the run. */
const request = defineResolver({
  name: "request",
  resolve: ({ trigger }) => (trigger.ref && findMessage(trigger.ref)) || { text: "" },
});
/** The week: every shift with who works it, and every person with their roles, hours and days off. */
const schedule = defineResolver({
  name: "schedule",
  resolve: () => {
    const { shifts, people } = getSchedule();
    return { shifts: shifts.map(({ id, day, slot, role, person }) => ({ id, day, slot, role, person })), people };
  },
});

const rules = [
  "You keep a café's weekly shift schedule for its manager. Every shift is 8 hours.",
  "Before you give anyone a shift, call find_available for it and pick from that list, fewest hours first.",
  "When someone cannot work a day, record it with set_time_off, then cover each of their shifts that day.",
  "The engine decides each assign_shift: applied, waiting for the manager's approval, or refused with the reason. When a change is refused, do not make another change in its place: say what was refused and who could take the shift.",
];
const tools = [findAvailable, assignShiftTo, markTimeOff];
/** Each request gets a run of its own. (By default, changes to one artifact share a run, and every request here is a change to the week.) */
const group = (e: LogEvent) => `request:${e.ref ?? e.seq}` as const;

/** Every message in the chat goes to the agent. */
export const scheduleChat = defineInteraction({
  name: "schedule.chat",
  trigger: { on: "schedule.messaged", group },
  context: [request, schedule],
  instructions: [...rules, 'The manager wrote to you in the chat: "request" is their message. Do what it asks, then answer with reply_in_chat.'].join("\n"),
  tools: [...tools, replyInChat],
});

/** A note on a shift that tags @agent. */
export const shiftNote = defineInteraction({
  name: "schedule.shift_note",
  trigger: { on: "schedule.noted", when: (e) => e.meta?.mentionsAgent === true, group },
  context: [request, schedule],
  instructions: [...rules, 'A person tagged you in a note on a shift: "request" has the note and the shift\'s id. Do what it asks for that shift, then answer with note_on_shift.'].join("\n"),
  tools: [...tools, noteOnShift],
});
