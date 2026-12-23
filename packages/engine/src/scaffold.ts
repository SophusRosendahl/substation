/**
 * Writes a starter agent setup for a kind of change no interaction handles
 * yet, so the agent answers the first time a person tags it. The Vite plugin
 * calls it in dev; the files are the app's own code from then on, and are
 * never overwritten.
 *
 * For `ticket:t_1` + `commented` it writes:
 * - `agent/ticket.ts`: what the agent reads (the `ticket` resolver, through
 *   the app's `GET /tickets/:id` route when there is one) and the interaction
 *   that wakes it on `ticket.commented` with @agent;
 * - `agent/tools.ts`, if missing: what the agent can do. Every export there is
 *   a tool (`defineAction`) that the interaction offers;
 * - one line in `agent/interactions.ts` that registers the interaction.
 *
 * `scaffoldEngine` writes `agent/engine.ts` (and an empty
 * `agent/interactions.ts`) when an app has none yet, on the dev server's
 * first request to the engine.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArtifact, type LogEvent } from "@agentos/core";

export interface ScaffoldOptions {
  /** The app's root (the Vite root). */
  root: string;
  /** The person's change that nothing handles yet. */
  event: LogEvent;
  /** The app's API module, relative to the root (e.g. `./server/api.ts`), and its routes, to read the item through. */
  api?: { module: string; routes: readonly string[] };
}

export interface ScaffoldResult {
  /** Files written or changed, relative to the root. */
  written: string[];
  /** Why nothing was written, when nothing was. */
  skipped?: string;
}

const camel = (word: string) => word.replace(/[_-](\w)/g, (_, c: string) => c.toUpperCase());
const pascal = (word: string) => camel(word).replace(/^\w/, (c) => c.toUpperCase());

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

/** What a starter interaction tells the agent: the same in the files agentos writes and in AgentOS's own starters. */
export function starterInstructions(type: string): string {
  return [
    `A person tagged you on this ${type}. Their request is the change in the input: find it in "${type}" (by its ref, if it has one).`,
    "Do what they ask with your tools, and answer in your finish summary. If something is not possible with your tools, say so plainly.",
  ].join("\n");
}

export function scaffoldAgent({ root, event, api }: ScaffoldOptions): ScaffoldResult {
  const { type } = parseArtifact(event.artifact);
  const id = camel(type);
  const interactionName = `${id}${pascal(event.change)}`;
  const trigger = `${type}.${event.change}`;
  const agentDir = path.join(root, "agent");
  const itemFile = path.join(agentDir, `${type}.ts`);
  const toolsFile = path.join(agentDir, "tools.ts");
  const interactionsFile = path.join(agentDir, "interactions.ts");
  if (!/^[a-z][a-z0-9_]*$/.test(type)) return { written: [], skipped: `the artifact type "${type}" is not a snake_case word, so it cannot name a file.` };
  // The change goes into the code written below (a name, a string): only a plain word may.
  if (!WORD.test(event.change)) return { written: [], skipped: `the change "${event.change.slice(0, 40)}" is not a snake_case word (e.g. "commented"), so no code is written for it.` };
  if (existsSync(itemFile)) {
    return { written: [], skipped: `agent/${type}.ts exists. Add an interaction on "${trigger}" there and export it from agent/interactions.ts.` };
  }

  const read = api && readRoute(type, api.routes);
  const apiImport = read ? path.relative(agentDir, path.resolve(root, api.module)).replace(/\\/g, "/").replace(/\.tsx?$/, ".js") : undefined;
  const resolve = read
    ? `({ trigger }) => api.request("GET", \`${read.base}/\${encodeURIComponent(parseArtifact(trigger.artifact).id)}\`)`
    : `({ trigger }) => {
    const id = parseArtifact(trigger.artifact).id;
    throw new Error(\`Edit agent/${type}.ts: return the ${type} \${id} from your data here (the app has no GET /${type}s/:id route to read it through).\`);
  }`;
  const item = `/**
 * Written by agentos the first time a person tagged @agent on a ${type} (${trigger}).
 * It is yours to edit. What the agent reads: \`${id}\` below. What it can do:
 * every tool exported from agent/tools.ts.
 */
import { defineInteraction, defineResolver, parseArtifact } from "@agentos/core";
${read ? `import { api } from "${apiImport!.startsWith(".") ? apiImport : `./${apiImport}`}";\n` : ""}import * as tools from "./tools.js";

/** What the agent reads: the ${type}${read ? `, through your API's ${read.route}` : ""}. */
export const ${id} = defineResolver({
  name: "${type}",
  resolve: ${resolve},
});

/** Wakes the agent when a person tags @agent on a ${type}. */
export const ${interactionName} = defineInteraction({
  name: "${trigger}",
  trigger: { on: "${trigger}", when: (e) => e.meta?.mentionsAgent === true },
  context: [${id}],
  instructions: [
${starterInstructions(type).split("\n").map((line) => `    ${JSON.stringify(line)},`).join("\n")}
  ].join("\\n"),
  actions: Object.values(tools),
});
`;
  const tools = `/**
 * What the agent can do: every export here is a tool it may call, checked by
 * the tool's policy. Mark one with defineAction, e.g.
 *
 *   export const closeTicket = defineAction({
 *     name: "close_ticket",
 *     description: "Close the ticket, with the reason.",
 *     input: z.object({ ticketId: z.string(), reason: z.string() }),
 *     target: ({ ticketId }) => \`ticket:\${ticketId}\`,
 *     policy: "propose", // a person approves it first; "auto" applies it
 *     execute: ({ ticketId, reason }) => tickets.close(ticketId, reason),
 *   });
 */
export {};
`;
  const written: string[] = [];
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(itemFile, item);
  written.push(`agent/${type}.ts`);
  if (!existsSync(toolsFile)) {
    writeFileSync(toolsFile, tools);
    written.push("agent/tools.ts");
  }
  const line = `export { ${interactionName} } from "./${type}.js";\n`;
  // A lone `export {};` (an empty interactions file) is not needed once the file exports something.
  const current = existsSync(interactionsFile) ? readFileSync(interactionsFile, "utf8").replace(/^export \{\};\n?/m, "") : "";
  writeFileSync(interactionsFile, `${current}${current && !current.endsWith("\n") ? "\n" : ""}${line}`);
  written.push("agent/interactions.ts");
  return { written };
}

/** Writes the engine module (and `agent/interactions.ts`, if missing) when `engine` (relative to the root) does not exist. */
export function scaffoldEngine(root: string, engine: string): ScaffoldResult {
  const engineFile = path.resolve(root, engine);
  if (existsSync(engineFile)) return { written: [], skipped: `${engine} exists.` };
  const dir = path.dirname(engineFile);
  const interactionsFile = path.join(dir, "interactions.ts");
  const rel = (file: string) => path.relative(root, file).replace(/\\/g, "/");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    engineFile,
    `/**
 * Written by agentos the first time the app connected to it. It is yours to
 * edit. The engine runs every interaction exported from ./interactions.ts and
 * keeps its event log next to the app's data (AGENTOS_DATA_DIR, default data/).
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createEngine, sqliteStorage } from "@agentos/engine";
import * as defined from "./interactions.js";

const dataDir = path.resolve(process.env.AGENTOS_DATA_DIR ?? "data");
mkdirSync(dataDir, { recursive: true });

export const engine = createEngine({ interactions: Object.values(defined), storage: sqliteStorage(path.join(dataDir, "agentos.db")) });
`,
  );
  const written = [rel(engineFile)];
  if (!existsSync(interactionsFile)) {
    writeFileSync(interactionsFile, `/** What wakes the agent. Every export is an interaction the engine runs; agentos adds one here when a person first tags @agent on something new. */\nexport {};\n`);
    written.push(rel(interactionsFile));
  }
  return { written };
}
