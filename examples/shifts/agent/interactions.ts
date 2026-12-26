/** What wakes the agent, what it reads first, and what it may do. Every export is registered (agent/station.ts). */
import { defineInteraction, defineResolver, type LogEvent } from "@substation-ai/engine";
import { DAYS, findMessage, getSchedule } from "../server/schedule.js";
import { assignShiftTo, findAvailable, markTimeOff, replyInChat } from "./tools.js";

/** What the manager asked: the chat message that started the run. */
const request = defineResolver({
  name: "request",
  resolve: ({ trigger }) => (trigger.ref && findMessage(trigger.ref)) || { text: "" },
});
/** The week: today, every shift with who works it, and every person with their roles, hours and days off. */
const schedule = defineResolver({
  name: "schedule",
  resolve: () => {
    const { shifts, people } = getSchedule();
    // Today's weekday, so "Maria is out" means today, or her next shift.
    const today = DAYS[(new Date().getDay() + 6) % 7];
    return { today, shifts: shifts.map(({ id, day, slot, role, person }) => ({ id, day, slot, role, person })), people };
  },
});

const rules = [
  "You keep a café's weekly shift schedule for its manager. Every shift is 8 hours.",
  "Before you give anyone a shift, call find_available for it and pick from that list, fewest hours first.",
  "When someone cannot work a day, record it with set_time_off, then cover each of their shifts that day. With no day named, they mean today (schedule.today), or their next shift from today.",
  "The engine decides each assign_shift: applied, waiting for the manager's approval, or refused with the reason.",
];
/** Each message gets a run of its own. (By default, changes to one artifact share a run, and every message here is a change to the week.) */
const group = (e: LogEvent) => `request:${e.ref ?? e.seq}` as const;

/** Every message in the chat goes to the agent. */
export const scheduleChat = defineInteraction({
  name: "schedule.chat",
  trigger: { on: "schedule.messaged", group },
  context: [request, schedule],
  instructions: [...rules, 'The manager wrote to you in the chat: "request" is their message. Do what it asks, then answer with reply_in_chat in one or two short sentences.'].join("\n"),
  tools: [findAvailable, assignShiftTo, markTimeOff, replyInChat],
});
