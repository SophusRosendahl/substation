/**
 * `@agent` as a word of its own: "please @agent fix this" mentions the agent,
 * "ops@agent.example.com" does not. Apps use it when they record a human
 * change (`meta.mentionsAgent`) and to decide where the UI shows the agent's
 * status, so both sides follow one rule.
 */
export const MENTION = /(^|\s)@agent\b/i;

export function mentionsAgent(text: string): boolean {
  return MENTION.test(text);
}
