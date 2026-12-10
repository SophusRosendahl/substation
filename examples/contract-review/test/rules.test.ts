import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.AGENTOS_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "agentos-rules-"));
const { db } = await import("../agent/db.js");
const { editPolicy } = await import("../agent/actions.js");

const S7 = "two (2) times the fees paid by Customer";
const S12 = "three (3) times the fees paid";

test("no rule: edits need approval", () => {
  const v = editPolicy("contract", [S7]);
  assert.equal(v.decision, "propose");
  assert.match(v.reason!, /No rule covers §7 Limitation of Liability/);
});

test("seeded rule: the playbook may not be edited", () => {
  const v = editPolicy("playbook", ["Never agree to a multiple of fees"]);
  assert.equal(v.decision, "deny");
  assert.match(v.reason!, /owned by Legal Ops/);
});

test("section rule beats document rule; strictest decision across edits wins", () => {
  const doc = db.addRule({ docId: "contract", decision: "auto", note: "Trusted for this deal" });
  assert.equal(editPolicy("contract", [S7, S12]).decision, "auto");

  const s12 = db.addRule({ docId: "contract", blockId: "s12", decision: "propose", note: "Indemnities need a lawyer" });
  assert.equal(editPolicy("contract", [S7]).decision, "auto", "§7 falls back to the document rule");
  const both = editPolicy("contract", [S7, S12]);
  assert.equal(both.decision, "propose", "§12 is stricter");
  assert.match(both.reason!, /§12 Indemnification/);

  const lock = db.addRule({ docId: "contract", blockId: "s7", decision: "deny", note: "Locked" });
  assert.equal(editPolicy("contract", [S7, S12]).decision, "deny");
  [doc, s12, lock].forEach((r) => db.deleteRule(r.id));
  assert.equal(editPolicy("contract", [S7]).decision, "propose");
});
