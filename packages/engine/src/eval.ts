/**
 * `substation eval`: plays the cases of an app's agent/intent.yaml and
 * reports whether the agent did what each one says. A case is played once per
 * row of `try`: the app is started fresh, the change is made the way the page
 * makes it (`via`, after what the case says came first: `given`), recorded if
 * the app's server does not do that itself, and the agent's calls are compared
 * with the case's output. Two checks come for free on every row: the run does not
 * fail, and after a refusal the agent does not make that change another way.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { mentionsAgent } from "@substation-ai/core";
import { fill, judge, loadIntent, playedWith, type IntentRequest, type IntentResult, type ObservedCall } from "./intent.js";
import { intentFile } from "./intent-file.js";
import { startApp, type StartedApp } from "./testing.js";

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

type Run = { id: string; status: string; summary?: string };

/**
 * Makes a request as the page would, and returns the answer. One the app cannot take yet (409: the agent is still
 * working on the step a person approves) is made again until it can.
 */
async function send(app: StartedApp, request: IntentRequest): Promise<{ id?: unknown }> {
  const { method, path: route, body } = request;
  const answer = await app.until(`${method} ${route} to be accepted`, async () => {
    const res = await fetch(`${app.url}${route}`, { method, headers: { "content-type": "application/json", "x-user": "u_sam" }, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    if (res.status === 409) throw new Error(text);
    return { ok: res.ok, status: res.status, text };
  }, 180_000);
  if (!answer.ok) throw new Error(`${method} ${route}: ${answer.status} ${answer.text}`);
  return (answer.text ? JSON.parse(answer.text) : {}) ?? {};
}

/** Waits until nothing about `target` is queued or working (a run that waits for an answer has settled). Oldest run first. */
async function settled(app: StartedApp, target: string): Promise<Run[]> {
  await new Promise((r) => setTimeout(r, 500)); // a moment for the run to be queued
  const runs = await app.until("the agent's runs to settle", async () => {
    const all = (await app.runs(target)) as Run[];
    return all.every((r) => !["queued", "running"].includes(r.status)) ? all : undefined;
  }, 180_000);
  return [...runs].reverse();
}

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
      const [via, on] = [c.via ?? entry.via, c.on ?? entry.on];
      if (!via || !on) {
        report.skipped.push(`${type}: "${c.input}" (no via or on)`);
        continue;
      }
      const rows = c.try.length ? c.try : playedWith(c, via, on).length ? [] : [{}];
      if (!rows.length) report.skipped.push(`${type}: "${c.input}" (placeholders and no try)`);
      for (const values of rows) {
        const input = fill(c.input, values);
        const start = Date.now();
        log(`▸ ${type}: ${input}`);
        const row: EvalRow = { type, input, passed: false, failures: [], calls: [], seconds: 0 };
        report.rows.push(row);
        const app = await startApp(dir, { model, quiet: true });
        try {
          const known: Record<string, string> = { ...values, input };
          const play = async (request: IntentRequest) => {
            const answer = await send(app, fill(request, known));
            if (answer.id && !known.id) known.id = String(answer.id);
            return answer;
          };
          const change = type.slice(type.indexOf(".") + 1);
          const recorded = async (target: string) => (await app.events(target)).filter((e) => e.artifact === target && e.change === change).length;
          for (const request of c.given) await play(request);
          // What the agent did before the input is not part of the case.
          const started = c.given.length > 0;
          const earlier = started ? (await settled(app, fill(on, known))).map((r) => r.id) : [];
          const before = started ? await recorded(fill(on, known)) : 0;
          const saved = await play(via);
          const target = fill(on, known);
          if ((await recorded(target)) === before) {
            await app.post("/substation/events", {
              artifact: target,
              change,
              actor: { kind: "human", id: "u_sam", name: "Sam" },
              ...(saved.id ? { ref: String(saved.id) } : {}),
              ...(mentionsAgent(input) ? { meta: { mentionsAgent: true } } : {}),
            });
          }
          const runs = (await settled(app, target)).filter((r) => !earlier.includes(r.id));
          const calls: ObservedCall[] = [];
          let asked = ((await app.json(`/substation/approvals?target=${encodeURIComponent(target)}`)) as unknown[]).length > 0;
          for (const run of runs) {
            for (const d of (await app.detail(run.id)) as { kind: string; tool?: string; input?: unknown; readOnly?: boolean; result?: { status: string; reason?: string; message?: string } }[]) {
              if (d.kind !== "tool_call" || !d.tool || d.tool === "finish" || d.tool === "report_progress") continue;
              if (d.tool === "request_approval") {
                asked = true;
                continue;
              }
              calls.push({ tool: d.tool, input: d.input, result: STATUS[d.result?.status ?? ""] ?? "error", ...(d.result?.status !== "executed" && (d.result?.reason ?? d.result?.message) ? { reason: d.result.reason ?? d.result.message } : {}), readOnly: d.readOnly === true });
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
        row.seconds = Math.round((Date.now() - start) / 1000);
        log(row.passed ? `  ✓ passed (${row.seconds} s)` : `  ✗ ${row.failures.join("\n  ✗ ")}`);
      }
    }
  }
  return report;
}
