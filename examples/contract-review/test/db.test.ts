import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

const dataDir = mkdtempSync(path.join(os.tmpdir(), "agentos-db-"));
process.env.AGENTOS_DATA_DIR = dataDir;
const { db } = await import("../agent/db.js");
after(() => rmSync(dataDir, { recursive: true, force: true }));

const text = (docId: string, blockId: string) => db.doc(docId)!.blocks.find((b) => b.id === blockId)!.text;
const problems = (docId: string, edits: { find: string; replace: string }[]) => {
  try {
    db.checkQuotes(docId, edits);
    return "";
  } catch (err) {
    assert.equal((err as Error).name, "StaleError");
    return (err as Error).message;
  }
};

test("checkQuotes accepts exact, unique, separate quotes", () => {
  assert.equal(problems("contract", [{ find: "twenty-four (24) months", replace: "twelve (12) months" }, { find: "three (3) times", replace: "one (1) times" }]), "");
});

test("checkQuotes names the closest text when a quote is not found", () => {
  const msg = problems("contract", [{ find: "two (2) times the fees paid by the Customer", replace: "x" }]);
  assert.match(msg, /^Edit 1 of 1: "two \(2\) times the fees paid by the Customer" is not in doc:contract\./);
  assert.match(msg, /Closest text, in §7 Limitation of Liability \(s7\): "two \(2\) times the fees paid by Customer/);
  assert.match(msg, /yours differs after "…\(2\) times the fees paid by "\. Quote the current text exactly/);
});

test("checkQuotes says when only quote marks or spacing differ", () => {
  const msg = problems("contract", [{ find: "“Fees” means the  amounts payable", replace: "x" }]);
  assert.match(msg, /differs only in quote marks, dashes or spacing/);
});

test("checkQuotes lists the sections of a quote that occurs more than once", () => {
  const msg = problems("contract", [{ find: "thirty (30) days", replace: "fourteen (14) days" }]);
  assert.match(msg, /occurs 3 times \(in §3 Fees and Payment \(s3\), §10 Suspension \(s10\), §11 Termination \(s11\)\)\. Quote a longer passage/);
});

test("checkQuotes explains a quote that spans two sections", () => {
  const msg = problems("contract", [{ find: "indirect or consequential loss. 8. Warranties.", replace: "x" }]);
  assert.match(msg, /spans two sections\. A quote must lie within one section; split it into one edit per section\./);
});

test("checkQuotes refuses no-op, duplicate and overlapping edits, numbering each", () => {
  assert.match(problems("contract", [{ find: "material breach", replace: "material breach" }]), /Edit 1 of 1: replace is the same as find, so it changes nothing/);
  assert.match(
    problems("contract", [{ find: "Governing Law", replace: "Applicable Law" }, { find: "Governing Law", replace: "Governing Law and Jurisdiction" }]),
    /^Edits 1 and 2 quote the same text in §13 Governing Law \(s13\); merge them into one edit\.$/,
  );
  assert.match(
    problems("contract", [
      { find: "Governing Law. This Agreement", replace: "x" },
      { find: "Suspension.", replace: "Pause." },
      { find: "This Agreement is governed by", replace: "y" },
    ]),
    /^Edits 1 and 3 overlap in §13 Governing Law \(s13\)/,
  );
});

test("checkQuotes reports every problem at once", () => {
  const msg = problems("contract", [
    { find: "no such text anywhere", replace: "x" },
    { find: "twenty-four (24) months", replace: "twelve (12) months" },
    { find: "thirty (30) days", replace: "x" },
  ]);
  assert.match(msg, /Edit 1 of 3: "no such text anywhere" is not in doc:contract\./);
  assert.doesNotMatch(msg, /Edit 2 of 3/);
  assert.match(msg, /Edit 3 of 3: "thirty \(30\) days" occurs 3 times/);
});

test("checkQuotes on an unknown document lists the valid ids", () => {
  assert.equal(problems("contrakt", [{ find: "x", replace: "y" }]), "No document contrakt. Valid ids: contract, playbook.");
});

test("replaceAll resolves every quote in the original text, not after earlier edits", () => {
  // Edit 1 puts §12's wording into §7; edit 2 still lands in §12, where its quote was.
  db.replaceAll("contract", [
    { find: "twenty-four (24) months", replace: "twelve (12) months" },
    { find: "in the twelve (12) months preceding the claim", replace: "in the 12 months before the claim" },
  ]);
  assert.match(text("contract", "s7"), /fees paid by Customer in the twelve \(12\) months preceding the claim\./);
  assert.match(text("contract", "s12"), /fees paid in the 12 months before the claim, notwithstanding Section 7\./);
});

test("replaceAll applies several edits in one section and takes replacements literally", () => {
  db.replaceAll("contract", [
    { find: "Customer Data.", replace: "Customer Data ($& stays as typed)." },
    { find: "Each party retains", replace: "Both parties retain" },
  ]);
  assert.equal(
    text("contract", "s9"),
    "9. Intellectual Property. Both parties retain all rights in its pre-existing intellectual property. Customer owns all Customer Data ($& stays as typed).",
  );
});

test("replaceAll writes nothing when any edit no longer matches", () => {
  const before = db.doc("contract")!.blocks;
  assert.throws(
    () => db.replaceAll("contract", [{ find: "Late amounts bear interest", replace: "Late amounts accrue interest" }, { find: "twenty-four (24) months", replace: "x" }]),
    (err: Error) => err.name === "StaleError" && /^The document changed since these edits were made\. Edit 2 of 2/.test(err.message),
  );
  assert.deepEqual(db.doc("contract")!.blocks, before);
});

test("setRule keeps one rule per scope: a new rule replaces the scope's rule", () => {
  const first = db.setRule({ docId: "contract", blockId: "s12", decision: "auto", note: "Trusted" });
  assert.equal(first.replaced, false);
  const second = db.setRule({ docId: "contract", blockId: "s12", decision: "deny", note: "Indemnities are locked" });
  assert.equal(second.replaced, true);
  assert.equal(second.rule.id, first.rule.id, "the scope's rule keeps its id");
  assert.deepEqual(
    db.rules().filter((r) => r.docId === "contract").map((r) => [r.blockId, r.decision, r.note]),
    [["s12", "deny", "Indemnities are locked"]],
  );
  // The whole-document scope (no block) is a scope of its own.
  const doc = db.setRule({ docId: "contract", decision: "propose", note: "" });
  const docAgain = db.setRule({ docId: "contract", decision: "auto", note: "Trusted" });
  assert.equal(docAgain.rule.id, doc.rule.id);
  assert.equal(db.rules().filter((r) => r.docId === "contract").length, 2);
  [second.rule.id, doc.rule.id].forEach((id) => db.deleteRule(id));
});

test("setRule on a scope that holds several rules (older data) leaves one", () => {
  const sql = new DatabaseSync(path.join(dataDir, "app.db"));
  const insert = sql.prepare("INSERT INTO rules (id, doc_id, block_id, decision, note, created_at) VALUES (?, 'contract', 's7', ?, '', ?)");
  insert.run("r_a", "auto", "2026-01-01T00:00:00.000Z");
  insert.run("r_b", "deny", "2026-02-01T00:00:00.000Z");
  sql.close();
  const { rule } = db.setRule({ docId: "contract", blockId: "s7", decision: "propose", note: "" });
  assert.deepEqual(db.rules().filter((r) => r.blockId === "s7").map((r) => [r.id, r.decision]), [["r_a", "propose"]]);
  db.deleteRule(rule.id);
});
