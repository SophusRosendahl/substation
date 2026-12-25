/**
 * The app's own API, under /api: what the page calls. Nothing here knows
 * about the agent. The page records each chat message in the event log
 * itself, with useAgentic (src/App.tsx).
 */
import { appApi } from "@substation-ai/engine";
import { addMessage, getSchedule, messageInput } from "./schedule.js";

/** v0 has no sign-in: everyone is Sam, the manager. */
export const user = { kind: "human", id: "u_sam", name: "Sam" } as const;

export const api = appApi({
  "GET /schedule": () => getSchedule(),
  "POST /chat": async ({ body }) => addMessage(user.name, (await body(messageInput)).body),
});
