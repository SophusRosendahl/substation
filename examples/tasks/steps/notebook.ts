/**
 * Plumbing for build.ipynb, which runs in Deno's Jupyter kernel: a copy of the
 * app to build on (build/tasks, git-ignored), its dev server, and what the
 * page does when a person comments. The notebook's cells are the steps.
 */
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const source = path.join(root, "examples/tasks");
const dir = path.join(root, "build/tasks");
const port = Number(Deno.env.get("PORT") ?? 5180);
const base = `http://localhost:${port}`;
const sam = { kind: "human", id: "u_sam", name: "Sam" };
/** The dev server's process group, kept in a file so a restarted kernel can stop the one it left running. */
const pidFile = path.join(root, "build/tasks.pid");

type Ticket = { id: string; title: string; status: string; assignee: string; comments: { author: string; body: string }[] };
type Run = { id: string; status: string; summary?: string };

/** What a cell shows: markdown, or HTML. */
const markdown = (text: string): Deno.jupyter.Displayable => ({ [Deno.jupyter.$display]: () => ({ "text/markdown": text }) });
const html = (text: string): Deno.jupyter.Displayable => ({ [Deno.jupyter.$display]: () => ({ "text/html": text }) });
const fence = (lang: string, text: string) => "```" + lang + "\n" + text.trimEnd() + "\n```";

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(base + url, init);
  if (!res.ok) throw new Error(`${url}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}
const post = <T>(url: string, body: unknown) => json<T>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function until<T>(what: string, check: () => Promise<T | undefined>, ms = 60_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check().catch(() => undefined);
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}. The dev server's log is in build/tasks/dev.log.`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

let server: Deno.ChildProcess | undefined;

export const app = {
  dir,
  url: base,

  /** A fresh copy of the app in examples/tasks (step 1), in build/tasks. The steps' patches stay in examples/tasks/steps. */
  copy() {
    app.stop();
    rmSync(dir, { recursive: true, force: true });
    cpSync(source, dir, { recursive: true, filter: (f) => !/[\\/](node_modules|data|dist-types|agent|steps|README\.md|build\.ipynb)$/.test(f) });
    return app.tree();
  },

  /** The app's files, as a list. */
  tree() {
    const walk = (d: string): string[] =>
      readdirSync(path.join(dir, d), { withFileTypes: true })
        .filter((e) => !["data", "dev.log", "tsconfig.app.json", "tsconfig.node.json"].includes(e.name))
        .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    return markdown(walk(".").sort().map((f) => `- \`${f}\``).join("\n"));
  },

  /** A file of the app; with `from`, only the lines from the first that contains it, up to `lines` of them. */
  show(file: string, from?: string, lines = 12) {
    const text = readFileSync(path.join(dir, file), "utf8");
    const all = text.split("\n");
    const start = from ? Math.max(0, all.findIndex((l) => l.includes(from))) : 0;
    const part = from ? all.slice(start, start + lines).join("\n") : text;
    return markdown(`\`${file}\`\n\n${fence(path.extname(file).slice(1), part)}`);
  },

  /** Applies a step's patch to the copy, as `git apply examples/tasks/steps/<step>` does to the repo, and shows the diff. */
  async apply(step: string) {
    const patch = path.join(source, "steps", step);
    const out = await new Deno.Command("git", { args: ["apply", "-p3", `--directory=${path.relative(root, dir)}`, patch], cwd: root }).output();
    if (!out.success) throw new Error(`git apply ${step} failed: ${new TextDecoder().decode(out.stderr)}Run app.copy() and the steps before this one again.`);
    // A running dev server reloads the engine when agent/ changes: give it a moment.
    if (server) await new Promise((r) => setTimeout(r, 3000));
    return markdown(fence("diff", readFileSync(patch, "utf8").replace(/^(diff --git|index) .*\n/gm, "").replaceAll("a/examples/tasks/", "").replaceAll("b/examples/tasks/", "")));
  },

  /**
   * Starts `vite` in the copy, as `npm run dev` would, and waits for the app.
   * The agent's worker is agentos's test bed: a real model when a key is set
   * (ANTHROPIC_API_KEY or others, see e2e/model.ts), else the mocked one.
   */
  async start() {
    if (server) return app.open();
    if (await fetch(base).then(() => true, () => false)) throw new Error(`Something else already answers on port ${port}. Stop it, or set PORT before starting the kernel.`);
    const log = await Deno.open(path.join(dir, "dev.log"), { write: true, create: true, append: true });
    server = new Deno.Command("node", {
      args: [path.join(root, "node_modules/vite/bin/vite.js"), "--port", String(port), "--strictPort"],
      cwd: dir,
      env: { AGENTOS_WORKER: path.join(root, "e2e/worker.ts") },
      stdout: "piped",
      stderr: "piped",
      detached: true,
    }).spawn();
    writeFileSync(pidFile, String(server.pid));
    const started = server;
    started.status.then(() => server === started && (server = undefined));
    server.stdout.pipeTo(log.writable, { preventClose: true }).catch(() => {});
    server.stderr.pipeTo(log.writable).catch(() => {});
    await until("the dev server", () => json("/api/tickets"), 30_000);
    return app.open();
  },

  /** Stops the dev server, and the agent's worker with it. */
  stop() {
    const pid = server?.pid ?? (existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : undefined);
    try {
      if (pid) Deno.kill(-pid, "SIGTERM");
    } catch {
      // already gone
    }
    rmSync(pidFile, { force: true });
    server = undefined;
  },

  /** The app, in the notebook. Open the link for a full browser tab. */
  open() {
    return html(`<p><a href="${base}" target="_blank">${base}</a></p><iframe src="${base}" width="100%" height="460" style="border:1px solid #ddd;border-radius:6px"></iframe>`);
  },

  /**
   * What the page does when you comment: saves the comment through the app's
   * API, then records it in the event log as useAgentic does after a save.
   * Returns the agent's run once it ends; a cell shows its answer.
   */
  async comment(ticketId: string, body: string): Promise<Run & Deno.jupyter.Displayable> {
    const before = new Set((await app.runs(ticketId)).map((r) => r.id));
    const saved = await post<{ id: string }>(`/api/tickets/${ticketId}/comments`, { body });
    await post("/agentos/events", { artifact: `ticket:${ticketId}`, change: "commented", actor: sam, ref: saved.id, meta: { mentionsAgent: /@agent\b/i.test(body) } });
    const run = await until("the agent's run to end", async () => (await app.runs(ticketId)).find((r) => !before.has(r.id) && !["queued", "running"].includes(r.status)));
    return Object.assign(run, { [Deno.jupyter.$display]: () => ({ "text/markdown": `**Agent** (run ${run.status}): ${run.summary ?? ""}` }) });
  },

  /** The agent's runs on a ticket, newest first. */
  runs: (ticketId: string) => json<Run[]>(`/agentos/runs?target=ticket:${ticketId}`),

  /** The ticket, as the app's API returns it. */
  async ticket(ticketId: string) {
    const t = await json<Ticket>(`/api/tickets/${ticketId}`);
    return markdown(`**${t.title}** · ${t.status.replace("_", " ")} · ${t.assignee}\n\n${t.comments.map((c) => `- **${c.author}**: ${c.body}`).join("\n")}`);
  },

  /** What the agent was told in a run: the prompt agentos compiled. */
  async prompt(runId: string) {
    const { detail } = await json<{ detail: { system?: string; user?: string }[] }>(`/agentos/runs/${runId}`);
    const prompt = detail.find((d) => d.system);
    return markdown(prompt ? fence("text", `${prompt.system}\n\n${prompt.user}`) : "(no prompt recorded)");
  },

  /** Whether agentos has written a file yet. */
  has: (file: string) => existsSync(path.join(dir, file)),
};
