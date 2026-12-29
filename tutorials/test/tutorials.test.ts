/** The tutorials: the code each one shows is the code it adds to the app, and the finished apps do what the text says. */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import type { ApprovalRequest, Proposal, Run } from "@substation-ai/core";

const tutorials = path.resolve(import.meta.dirname, "..");
const you = { kind: "human", id: "you", name: "You" };

/** The text of a notebook's cells. */
const cellsOf = (notebook: string) =>
  (JSON.parse(readFileSync(path.join(tutorials, notebook), "utf8")) as { cells: { cell_type: string; source: string[] }[] }).cells.map((c) => ({ code: c.cell_type === "code", text: c.source.join("") }));

/** The message the tutorial tells the reader to copy. */
const request = (notebook: string) => /```text\n(@agent .+)\n```/.exec(cellsOf(notebook).map((c) => c.text).join("\n"))![1]!;

for (const [notebook, folder] of [["1-build-a-document-reviewer.ipynb", "1-document-reviewer"], ["2-switch-the-harness.ipynb", "2-team-chat"]] as const) {
  test(`${notebook}: every code block with a file name is in that file of the app`, () => {
    const cells = cellsOf(notebook);
    let shown = 0;
    cells.forEach((cell, i) => {
      // The part of the app is the one the next addToApp() cell adds.
      const part = cells.slice(i).map((c) => c.code && /addToApp\("(.+?)"\)/.exec(c.text)?.[1]).find(Boolean);
      for (const [, file, code] of cell.text.matchAll(/\*\*`(.+?)`\*\*\n\n```tsx?\n([\s\S]+?)\n```/g)) {
        assert.ok(part, `${file} is shown, but no cell adds it`);
        const bare = (text: string) => text.replace(/^[ \t]+/gm, "");
        assert.ok(bare(readFileSync(path.join(tutorials, folder, part, file!), "utf8")).includes(bare(code!)), `The tutorial shows other code than ${folder}/${part}/${file}. Make them the same.`);
        shown++;
      }
    });
    assert.ok(shown > 5);
  });
}

async function until<T>(what: string, get: () => Promise<T | undefined | false>): Promise<T> {
  for (let i = 0; i < 150; i++) {
    const value = await get().catch(() => undefined);
    if (value) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Waited too long for ${what}`);
}

/** Puts the parts together as the notebook does, type-checks the app and starts it. Returns a function that calls it: GET, or POST with a body. */
async function start(t: TestContext, folder: string, parts: string[], port: number) {
  // In the repo, so the app finds the packages; git ignores tutorials/my-*.
  const app = path.join(tutorials, `my-test-${port}`);
  rmSync(app, { recursive: true, force: true });
  for (const part of parts) cpSync(path.join(tutorials, folder, part), app, { recursive: true });
  writeFileSync(path.join(app, "tsconfig.json"), JSON.stringify({ extends: "../../packages/tsconfig.test.json", compilerOptions: { module: "ESNext", moduleResolution: "Bundler", types: ["node", "vite/client"] }, include: ["."] }));
  const tsc = spawnSync("npx", ["tsc", "-p", app], { encoding: "utf8" });
  assert.equal(tsc.status, 0, tsc.stdout);
  const server = spawn(process.execPath, ["--import", "tsx", "server.ts"], { cwd: app, env: { ...process.env, PORT: String(port), SUBSTATION_MOCK_DELAY_MS: "100" }, stdio: "ignore" });
  t.after(async () => {
    const gone = new Promise((resolve) => server.once("exit", resolve));
    server.kill("SIGTERM");
    await gone;
    rmSync(app, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const call = async (at: string, body?: unknown) => {
    const res = await fetch(`http://localhost:${port}${at}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
    assert.ok(res.ok, `${at}: ${res.status}`);
    return res.json();
  };
  await until("the app", () => call("/substation/runs?target=app:ready"));
  return call;
}

test("tutorial 1: an @agent comment gives suggestions in sections 7 and 12, and Accept changes the contract", { timeout: 60_000 }, async (t) => {
  const call = await start(t, "1-document-reviewer", ["front-end", "substation", "agent"], 5197);
  const contract = async () => ((await call("/api/contract")) as { sections: { id: string; text: string }[] }).sections;
  const target = "contract:northwind";
  const before = await contract();
  // The page saves the comment, then records it with useAgentic.
  await call("/api/comments", { text: request("1-build-a-document-reviewer.ipynb") });
  await call("/substation/events", { artifact: target, change: "commented", actor: you, meta: { mentionsAgent: true } });
  const proposals = await until("two suggestions", async () => {
    const found = (await call(`/substation/proposals?target=${target}`)) as Proposal[];
    return found.length === 2 && found;
  });
  assert.deepEqual(proposals.map((p) => p.status), ["pending", "pending"]);
  assert.deepEqual(await contract(), before);
  for (const { id } of proposals) await call(`/substation/proposals/${id}/approve`, { by: you });
  const after = await contract();
  assert.deepEqual(after.filter((s, i) => s.text !== before[i]!.text).map((s) => s.id), ["s7", "s12"]);
});

// What step 4 of the tutorial explains: Pi stops at a question and continues in a second run; the Claude Agent SDK waits.
for (const [harness, extra, port, count] of [["pi", [], 5198, 2], ["claude-agent", ["claude-agent"], 5199, 1]] as const) {
  test(`tutorial 2: on ${harness} the agent asks for how many people and books the table in ${count} run${count > 1 ? "s" : ""}`, { timeout: 60_000 }, async (t) => {
    const call = await start(t, "2-team-chat", ["front-end", "agent", ...extra, "under-the-hood"], port);
    const target = "chat:team";
    await call("/api/messages", { text: request("2-switch-the-harness.ipynb") });
    await call("/substation/events", { artifact: target, change: "posted", actor: you, meta: { mentionsAgent: true } });
    const question = await until("the question", async () => ((await call(`/substation/approvals?target=${target}`)) as ApprovalRequest[])[0]);
    await call(`/substation/approvals/${question.id}/answer`, { choice: "4 people", by: you });
    const runs = await until("the agent to finish", async () => {
      const found = (await call(`/substation/runs?target=${target}`)) as Run[];
      return found[0]?.status === "done" && found;
    });
    assert.equal(runs.length, count);
    assert.ok(runs.every((r) => r.harness === harness));
    const { detail } = (await call(`/substation/runs/${question.run}`)) as { detail: { tool?: string }[] };
    const steps = detail.flatMap((d) => d.tool ?? []);
    assert.equal(steps[steps.indexOf("request_approval") + 1], count > 1 ? "finish" : "book_table");
    const texts = ((await call("/api/messages")) as { text: string }[]).map((m) => m.text);
    assert.deepEqual(texts.slice(1), ["Booked: Friday, a table for 4 people.", "Your table for 4 on Friday is booked."]);
  });
}
