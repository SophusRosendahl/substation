import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

const dataDir = mkdtempSync(path.join(os.tmpdir(), "agentos-rules-"));
process.env.AGENTOS_DATA_DIR = dataDir;
const { db } = await import("../agent/db.js");
const { editPolicy } = await import("../agent/actions.js");
after(() => rmSync(dataDir, { recursive: true, force: true }));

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
  assert.match(v.reason!, /Nothing from this call was applied\.$/, "every edit is refused, so there is nothing else to send");
});

test("section rule beats document rule; strictest decision across edits wins", () => {
  const { rule: doc } = db.setRule({ docId: "contract", decision: "auto", note: "Trusted for this deal" });
  assert.equal(editPolicy("contract", [S7, S12]).decision, "auto");

  const { rule: s12 } = db.setRule({ docId: "contract", blockId: "s12", decision: "propose", note: "Indemnities need a lawyer" });
  assert.equal(editPolicy("contract", [S7]).decision, "auto", "§7 falls back to the document rule");
  const both = editPolicy("contract", [S7, S12]);
  assert.equal(both.decision, "propose", "§12 is stricter");
  assert.match(both.reason!, /§12 Indemnification/);

  const { rule: lock } = db.setRule({ docId: "contract", blockId: "s7", decision: "deny", note: "Locked" });
  assert.equal(editPolicy("contract", [S7, S12]).decision, "deny");
  [doc, s12, lock].forEach((r) => db.deleteRule(r.id));
  assert.equal(editPolicy("contract", [S7]).decision, "propose");
});

test("edit-directly mode: applies where no rule covers the edit, and every rule still wins", () => {
  const v = editPolicy("contract", [S7, S12], false, "edit");
  assert.equal(v.decision, "auto");
  assert.match(v.reason!, /You asked for a direct edit and no rule covers/);
  const { rule } = db.setRule({ docId: "contract", blockId: "s12", decision: "propose", note: "Indemnities need a lawyer" });
  assert.equal(editPolicy("contract", [S7, S12], false, "edit").decision, "propose", "a rule needing approval beats the request");
  db.setRule({ docId: "contract", blockId: "s12", decision: "deny", note: "Locked" });
  assert.equal(editPolicy("contract", [S7, S12], false, "edit").decision, "deny");
  db.deleteRule(rule.id);
  assert.equal(editPolicy("playbook", ["Never agree to a multiple of fees"], false, "edit").decision, "deny", "the seeded playbook rule wins too");
});

test("a refused call says nothing was applied and which edits may be sent again", () => {
  const { rule } = db.setRule({ docId: "contract", blockId: "s12", decision: "deny", note: "Indemnities are locked" });
  const v = editPolicy("contract", [S7, S12]);
  assert.equal(v.decision, "deny");
  assert.match(v.reason!, /\("Indemnities are locked"\): edits are not allowed\./);
  assert.match(v.reason!, /Nothing from this call was applied\. You may send the other edits again in a new propose_edit call, without the edits to §12 Indemnification\./);
  // On approval a human reads it: no advice meant for the agent.
  const approving = editPolicy("contract", [S7, S12], true);
  assert.equal(approving.decision, "deny");
  assert.doesNotMatch(approving.reason!, /propose_edit/);
  db.deleteRule(rule.id);
});

test("several rules on one scope (older data): the strictest wins, whichever is older", () => {
  // setRule keeps one rule per scope; older data dirs may hold several.
  const sql = new DatabaseSync(path.join(dataDir, "app.db"));
  const insert = sql.prepare("INSERT INTO rules (id, doc_id, block_id, decision, note, created_at) VALUES (?, 'contract', 's12', ?, ?, ?)");
  insert.run("r_old_auto", "auto", "Trusted", "2026-01-01T00:00:00.000Z");
  insert.run("r_new_deny", "deny", "Indemnities are locked", "2026-02-01T00:00:00.000Z");
  assert.equal(editPolicy("contract", [S12]).decision, "deny", "a newer Never allow is not ignored");
  sql.prepare("UPDATE rules SET created_at = '2025-01-01T00:00:00.000Z' WHERE id = 'r_new_deny'").run();
  assert.equal(editPolicy("contract", [S12]).decision, "deny", "an older Never allow is not overridden");
  sql.prepare("DELETE FROM rules WHERE id IN ('r_old_auto', 'r_new_deny')").run();
  sql.close();
});

test("a quote that matches no single section gets no rule's verdict: the check reports it instead", () => {
  const { rule } = db.setRule({ docId: "contract", decision: "deny", note: "Locked" });
  const v = editPolicy("contract", ["text that is not in the contract"]);
  assert.equal(v.decision, "propose");
  assert.match(v.reason!, /No quoted text matches a single section yet/);
  assert.equal(editPolicy("contract", ["text that is not in the contract", S7]).decision, "deny", "the quotes that resolve still decide");
  db.deleteRule(rule.id);
});
