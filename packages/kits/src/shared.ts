import { isArtifactRef, type LogEvent } from "@substation-ai/core";
import { z } from "zod";

/** An id the agent passes back, e.g. a document or thread id: never a title, never a `type:` prefix. */
export const plainId = (example: string) =>
  z.string().regex(/^[\w-]+$/, `use the id exactly as the context gives it, e.g. "${example}": not a title, no "type:" prefix`);

/** A new row id such as "t_lx3k9a2f". */
export const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A person's request the app should refuse (HTTP 400, or 404 with `status`); the message states the fix. */
export class RequestError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "RequestError";
  }
}

/** An artifact ref the app put in an event's meta, e.g. a comment's thread. */
export function metaRef(event: LogEvent, key: string) {
  const ref = event.meta?.[key];
  return isArtifactRef(ref) ? ref : undefined;
}

/** Someone who can be assigned work or write comments. The agent's id is "agent". */
export interface Person { id: string; name: string }

/** "Sam (Legal)", "Agent", or the id itself. */
export const nameOf = (people: Person[], id: string | undefined) => (id === "agent" ? "Agent" : people.find((p) => p.id === id)?.name ?? id ?? "nobody");
