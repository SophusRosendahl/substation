/**
 * The app's data: one week of shifts at a café, the people who work them and
 * the manager's chat with the agent. In memory: it starts over when the server
 * restarts. People change it through the API (server/api.ts), the agent
 * through its tools (agent/tools.ts): one schema and one function for both.
 */
import { HttpError } from "@substation-ai/engine";
import { z } from "zod";

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const SLOTS = ["morning", "evening"] as const;
export const ROLES = ["counter", "kitchen"] as const;
/** Every shift is eight hours. */
export const HOURS = 8;
type Day = (typeof DAYS)[number];
type Role = (typeof ROLES)[number];

export interface Person {
  name: string;
  roles: Role[];
  /** The most hours they work in a week. */
  maxHours: number;
  /** Days they cannot work. */
  off: Day[];
}
export interface Message {
  id: string;
  author: string;
  body: string;
}
export interface Shift {
  id: string;
  day: Day;
  slot: (typeof SLOTS)[number];
  role: Role;
  /** Who works it; null while it is open. */
  person: string | null;
  notes: Message[];
}

const people: Person[] = [
  { name: "Maria", roles: ["counter"], maxHours: 32, off: [] },
  { name: "Jonas", roles: ["counter"], maxHours: 32, off: [] },
  { name: "Aisha", roles: ["counter", "kitchen"], maxHours: 32, off: [] },
  { name: "Tom", roles: ["kitchen"], maxHours: 40, off: ["sat", "sun"] },
  { name: "Lena", roles: ["kitchen", "counter"], maxHours: 32, off: [] },
];

/** Who works what, as `day slot role: person`; the two shifts without a person are open. */
const week: Record<string, string | null> = {
  "mon morning counter": "Maria", "tue morning counter": "Maria", "wed morning counter": "Aisha", "thu morning counter": "Maria",
  "fri morning counter": "Aisha", "sat morning counter": "Aisha", "sun morning counter": "Maria",
  "mon morning kitchen": "Tom", "tue morning kitchen": "Tom", "wed morning kitchen": "Tom", "thu morning kitchen": "Tom",
  "fri morning kitchen": "Tom", "sat morning kitchen": "Lena", "sun morning kitchen": "Lena",
  "mon evening counter": "Jonas", "tue evening counter": "Jonas", "wed evening counter": "Jonas", "thu evening counter": "Lena",
  "fri evening counter": "Lena", "sat evening counter": null, "sun evening counter": null,
};
const shifts = new Map<string, Shift>(
  Object.entries(week).map(([key, person]) => {
    const [day, slot, role] = key.split(" ") as [Day, Shift["slot"], Role];
    return [`${day}_${slot}_${role}`, { id: `${day}_${slot}_${role}`, day, slot, role, person, notes: [] }];
  }),
);
const chat: Message[] = [];

export const getShift = (id: string): Shift => shifts.get(id) ?? fail(`No shift ${id}. Shift ids look like thu_morning_counter; GET /api/schedule lists them.`);
export const getPerson = (name: string): Person => people.find((p) => p.name === name) ?? fail(`Nobody is called ${name}. The people are ${people.map((p) => p.name).join(", ")}.`);
const fail = (message: string): never => {
  throw new HttpError(message, 404);
};

/** The hours a person works this week. */
export const hoursOf = (name: string) => [...shifts.values()].filter((s) => s.person === name).length * HOURS;

/** The whole week: what the page shows and what the agent reads. */
export const getSchedule = () => ({
  shifts: [...shifts.values()],
  people: people.map((p) => ({ ...p, hours: hoursOf(p.name) })),
  chat,
});

/**
 * Why a person cannot take a shift, or undefined when they can. The one place
 * the café's hard rules live: the API refuses a person's change with it, and
 * the agent's tool denies a call with it (agent/tools.ts).
 */
export function whyNot(shift: Shift, name: string): string | undefined {
  const person = getPerson(name);
  if (shift.person === name) return undefined;
  if (!person.roles.includes(shift.role)) return `${name} does not work the ${shift.role}.`;
  if (person.off.includes(shift.day)) return `${name} is off on ${shift.day}.`;
  if (hoursOf(name) + HOURS > person.maxHours) return `${name} would be at ${hoursOf(name) + HOURS} hours, over their ${person.maxHours}.`;
  if ([...shifts.values()].some((s) => s.person === name && s.day === shift.day)) return `${name} already works on ${shift.day}.`;
  return undefined;
}

/** Who can take a shift, fewest hours first. */
export const available = (shift: Shift) =>
  people
    .filter((p) => p.name !== shift.person && !whyNot(shift, p.name))
    .map((p) => ({ name: p.name, hours: hoursOf(p.name), maxHours: p.maxHours }))
    .sort((a, b) => a.hours - b.hours);

/** Who works a shift: what the page's menu sends, and what the agent's assign_shift takes. `person: null` opens it. */
export const assignment = z.object({ person: z.string().min(1).max(80).nullable() });
export function assignShift(id: string, { person }: z.infer<typeof assignment>): Shift {
  const shift = getShift(id);
  const problem = person ? whyNot(shift, person) : undefined;
  if (problem) throw new HttpError(`${problem} Pick someone else, or leave the shift open.`, 409);
  shift.person = person;
  return shift;
}

/** A day a person cannot work. Their shifts that day stay theirs until someone covers them. */
export const timeOff = z.object({ person: z.string().min(1).max(80), day: z.enum(DAYS) });
export function setTimeOff({ person, day }: z.infer<typeof timeOff>): Person {
  const found = getPerson(person);
  if (!found.off.includes(day)) found.off.push(day);
  return found;
}

export const messageInput = z.object({ body: z.string().min(1).max(4000) });
let messages = 0;
const message = (author: string, body: string): Message => ({ id: `m_${++messages}`, author, body });
/** A message in the manager's chat with the agent. */
export function addMessage(author: string, body: string): Message {
  chat.push(message(author, body));
  return chat.at(-1)!;
}
/** A note on one shift. */
export function addNote(id: string, author: string, body: string): Message {
  const note = message(author, body);
  getShift(id).notes.push(note);
  return note;
}
/** A chat message or a shift's note, by id: what a person asked the agent. */
export function findMessage(id: string): { text: string; shiftId?: string } | undefined {
  const inChat = chat.find((m) => m.id === id);
  if (inChat) return { text: inChat.body };
  for (const shift of shifts.values()) {
    const note = shift.notes.find((n) => n.id === id);
    if (note) return { text: note.body, shiftId: shift.id };
  }
  return undefined;
}
