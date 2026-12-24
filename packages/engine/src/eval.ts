/**
 * `substation eval`: plays the cases of an app's agent/intent.yaml and
 * reports whether the agent did what each one says. A case is played once per
 * row of `try`: the app is started fresh, the change is made the way the page
 * makes it (`via`), recorded, and the agent's calls are compared with the
 * case's output. Two checks come for free on every row: the run does not
 * fail, and after a refusal the agent does not make that change another way.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { mentionsAgent } from "@substation-ai/core";
import { fill, judge, loadIntent, placeholders, type IntentResult, type ObservedCall } from "./intent.js";
import { intentFile } from "./intent-file.js";
import { startApp } from "./testing.js";

export interface EvalRow {
  /** The input type, e.g. `schedule.noted`. */
  type: string;
  /** The input as it was played, placeholders filled. */
  input: string;
  passed: boolean;
  /** What was wrong, in words. Empty when it passed. */
  failures: string[];
  /** What the agent did: `assign_shift {…} → refused`. */
  calls: string[];
  seconds: number;
}
export interface EvalReport {
  app: string;
  model: "mock" | "app";
  rows: EvalRow[];
  /** Cases that were not played, with the reason. */
  skipped: string[];
}

const STATUS: Record<string, IntentResult> = { executed: "applied", proposed: "proposed", denied: "refused" };

/** Plays the app's intent file. `model: "mock"` plays it on the scripted stand-in (for plumbing); "app" on the model the app uses. */
export async function runEval(dir: string, options: { model?: "mock" | "app"; log?: (line: string) => void } = {}): Promise<EvalReport> {
  const model = options.model ?? "app";
  const log = options.log ?? (() => {});
  const file = intentFile(dir);
  if (!existsSync(file)) throw new Error(`${file} does not exist. Run \`substation intent\` to create it, then add cases.`);
  const intent = loadIntent(file);
  const report: EvalReport = { app: path.basename(path.resolve(dir)), model, rows: [], skipped: [] };
  for (const [type, entry] of Object.entries(intent)) {
    for (const c of entry.cases) {
      if (!entry.via || !entry.on) {
        report.skipped.push(`${type}: "${c.input}" (no via or on)`);
        continue;
      }
      const rows = c.try.length ? c.try : placeholders([c.input, entry.via, entry.on, c.output.map((o) => o.args)]).length ? [] : [{}];
      if (!rows.length) report.skipped.push(`${type}: "${c.input}" (placeholders and no try)`);
      for (const values of rows) {
        const input = fill(c.input, values);
        const [method = "POST", route = ""] = fill(entry.via, values).split(/\s+/);
        const on = fill(entry.on, values);
        const started = Date.now();
        log(`▸ ${type}: ${input}`);
        const row: EvalRow = { type, input, passed: false, failures: [], calls: [], seconds: 0 };
        report.rows.push(row);
        const app = await startApp(dir, { model, quiet: true });
        try {
          const saved = (await app.json(route, { method, headers: { "content-type": "application/json", "x-user": "u_sam" }, body: JSON.stringify({ body: input }) })) as { id?: string };
          await app.post("/substation/events", {
            artifact: on,
            change: type.slice(type.indexOf(".") + 1),
            actor: { kind: "human", id: "u_sam", name: "Sam" },
            ...(saved?.id ? { ref: String(saved.id) } : {}),
            ...(mentionsAgent(input) ? { meta: { mentionsAgent: true } } : {}),
          });
          // A moment for the run to be queued, then until nothing is queued or working (a run that waits for an answer has settled).
          await new Promise((r) => setTimeout(r, 500));
          const runs = (await app
            .until("the agent's runs to settle", async () => {
              const all = (await app.runs(on)) as { id: string; status: string; summary?: string }[];
              return all.every((r) => !["queued", "running"].includes(r.status)) ? all : undefined;
            }, 180_000)) as { id: string; status: string; summary?: string }[];
          const calls: ObservedCall[] = [];
          let asked = ((await app.json(`/substation/approvals?target=${encodeURIComponent(on)}`)) as unknown[]).length > 0;
          for (const run of [...runs].reverse()) {
            for (const d of (await app.detail(run.id)) as { kind: string; tool?: string; input?: unknown; readOnly?: boolean; result?: { status: string } }[]) {
              if (d.kind !== "tool_call" || !d.tool || d.tool === "finish" || d.tool === "report_progress") continue;
              if (d.tool === "request_approval") {
                asked = true;
                continue;
              }
              calls.push({ tool: d.tool, input: d.input, result: STATUS[d.result?.status ?? ""] ?? "error", readOnly: d.readOnly === true });
            }
          }
          row.calls = [...calls.map((k) => `${k.tool} ${JSON.stringify(k.input)} → ${k.result}`), ...(asked ? ["asked the person"] : [])];
          row.failures = judge(fill(c.output, values), calls, asked, runs);
        } catch (err) {
          row.failures = [(err as Error).message];
        } finally {
          await app.stop();
        }
        row.passed = row.failures.length === 0;
        row.seconds = Math.round((Date.now() - started) / 1000);
        log(row.passed ? `  ✓ passed (${row.seconds} s)` : `  ✗ ${row.failures.join("\n  ✗ ")}`);
      }
    }
  }
  return report;
}
