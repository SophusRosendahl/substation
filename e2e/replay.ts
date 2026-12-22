/**
 * npm run replay <runId>: re-runs a run's interaction from the log against the
 * mocked model, on a copy of the data (app data and log are not touched).
 * Prints the tool calls of the original run and the replay as JSON.
 */
import { cpSync, existsSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const runId = process.argv[2];
if (!runId) {
  console.error("Usage: npm run replay <runId>. Find run ids in the thread's run status or GET /agentos/runs?target=comment:<id>.");
  process.exit(2);
}
const source = path.resolve(process.env.AGENTOS_DATA_DIR ?? fileURLToPath(new URL("../examples/contract-review/data", import.meta.url)));
if (!existsSync(path.join(source, "agentos.db"))) {
  console.error(`No log at ${source}/agentos.db. Run the app first (npm run dev), or set AGENTOS_DATA_DIR.`);
  process.exit(2);
}
const copy = mkdtempSync(path.join(os.tmpdir(), "agentos-replay-"));
cpSync(source, copy, { recursive: true });
process.env.AGENTOS_DATA_DIR = copy;
process.env.AGENTOS_MOCK_DELAY_MS ??= "0";

const { engine } = (await import("../examples/contract-review/agent/os.js")).os;
const { createHandler } = await import("@agentos/engine");
const { createClient } = await import("@agentos/client");
const { runWithPi } = await import("@agentos/client/pi");
const { mockModel } = await import("@agentos/client/mock");

const original = await engine.run(runId).catch((err: Error) => {
  console.error(err.message);
  process.exit(2);
});
const replay = await engine.replay(runId);

const server = createServer(createHandler(engine)).listen(0);
await new Promise((r) => server.once("listening", r));
const url = `http://localhost:${(server.address() as AddressInfo).port}/agentos`;
const client = createClient({ url, harness: "replay", interactions: [replay.interaction] });

let pkg = await client.claim();
while (pkg && pkg.run.id !== replay.id) pkg = await client.claim(); // skip other queued runs
if (!pkg) throw new Error("Replay run was not claimable.");
await runWithPi(pkg, client, { model: mockModel() });
const result = await engine.run(replay.id);
server.close();
engine.close();

const calls = (detail: typeof result.detail) =>
  detail.flatMap((d): Record<string, string>[] => (d.kind === "tool_call" ? [{ tool: d.tool, status: d.result.status }] : d.kind === "progress" ? [{ progress: d.message }] : []));
console.log(
  JSON.stringify(
    {
      original: { id: runId, status: original.run.status, steps: calls(original.detail) },
      replay: { id: replay.id, status: result.run.status, steps: calls(result.detail) },
      dataCopy: copy,
    },
    null,
    2,
  ),
);
