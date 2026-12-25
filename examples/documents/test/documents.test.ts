/**
 * The documents demo's agent side on a real engine: a comment that tags
 * @agent starts a run with the thread and the document as context; the
 * agent's edit waits as a proposal, and applies when a person accepts it.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

// The app keeps its data in SQLite files: give the test its own folder, before the app loads.
const data = (process.env.SUBSTATION_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "substation-documents-")));
const { station: agentOs } = await import("../agent/station.js");
const { comments } = await import("../agent/tools.js");
const { documents } = await import("../server/db.js");
const engine = agentOs.engine;
after(async () => {
  await agentOs.stop();
  rmSync(data, { recursive: true, force: true });
});

const sam = { kind: "human", id: "u_demo", name: "Sam (Legal)" } as const;
const section7 = () => documents.get("contract")!.blocks.find((b) => b.id === "s7")!.text;

test("@agent in a comment: the agent's edit is a proposal until a person accepts it", async () => {
  // A comment that does not tag the agent starts nothing.
  await comments.post(engine, { docId: "contract", body: "Is this the latest draft?" }, sam);
  assert.equal(await engine.claim({ harness: "test" }, AbortSignal.timeout(50)), null);

  await comments.post(engine, { docId: "contract", body: "@agent align this with our liability cap", anchorBlockId: "s7", anchorText: "two (2) times" }, sam);
  const pkg = await engine.claim({ harness: "test" });
  assert.ok(pkg);
  assert.equal((pkg.context as { document: { id: string } }).document.id, "contract");
  assert.deepEqual(pkg.tools.map((t) => t.name).slice(0, 3), ["read_document", "propose_edit", "reply_to_thread"]);

  const before = section7();
  const edit = await engine.callTool(pkg.run.id, "propose_edit", {
    input: { docId: "contract", edits: [{ find: "two (2) times", replace: "one (1) times", rationale: "The playbook caps liability at one times annual fees." }] },
    idempotencyKey: "a",
  });
  assert.equal(edit.status, "proposed");
  assert.equal(section7(), before);

  const [proposal] = await engine.proposals("doc:contract");
  await engine.approve(proposal!.id, sam);
  assert.match(section7(), /one \(1\) times/);
});
