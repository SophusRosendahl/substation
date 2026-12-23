/**
 * What AgentOS's starters are made of: the starter is the interaction it sets
 * up, in memory, the first time a person tags @agent on a kind of change
 * nothing handles (`ticket.commented`). See `AgentOS` in os.ts.
 */

/** What a starter is set up for: an artifact type or a change that is one snake_case word (`ticket`, `commented`). */
export const WORD = /^[a-z][a-z0-9_]*$/;

/** The app's `GET /<type>s/:id` (or `/<type>/:id`) route, if it has one: the route, and the path before the id. */
export function readRoute(type: string, routes: readonly string[]): { route: string; base: string } | undefined {
  const plural = type.endsWith("s") ? `${type}es` : `${type}s`;
  for (const name of [plural, type]) {
    const route = routes.find((r) => new RegExp(`^GET /${name}/:\\w+/?$`).test(r));
    if (route) return { route, base: `/${name}` };
  }
  return undefined;
}

/** What a starter tells the agent. */
export function starterInstructions(type: string): string {
  return [
    `A person tagged you on this ${type}. Their request is the change in the input: find it in "${type}" (by its ref, if it has one).`,
    "Do what they ask with your tools, and answer in your finish summary. If something is not possible with your tools, say so plainly.",
  ].join("\n");
}
