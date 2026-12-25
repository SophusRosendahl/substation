import { equal } from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setup, withEnv } from "../src/setup.js";

test("withEnv replaces a variable's line, commented out or not, and keeps the rest", () => {
  const before = "# Set one key.\nANTHROPIC_API_KEY=\n# SUBSTATION_MODEL=anthropic/claude-sonnet-4-6\n";
  equal(withEnv(before, { ANTHROPIC_API_KEY: "k", SUBSTATION_MODEL: "anthropic/x", SUBSTATION_HARNESS: "pi" }),
    "# Set one key.\nANTHROPIC_API_KEY=k\nSUBSTATION_MODEL=anthropic/x\nSUBSTATION_HARNESS=pi\n");
  equal(withEnv("", { SUBSTATION_MODEL: "mock" }), "SUBSTATION_MODEL=mock\n");
});

test("setup asks nothing once .env chooses, nor without a terminal", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "substation-setup-"));
  // node:test runs without a terminal: nothing is asked and nothing is written.
  const none = await setup(dir);
  equal(none.asked, false);
  equal(none.summary.startsWith("No terminal"), true);
  writeFileSync(path.join(dir, ".env"), "OPENAI_API_KEY=k\n");
  const keyed = await setup(dir);
  equal(keyed.asked, false);
  equal(keyed.summary.includes("openai/gpt-5.4-mini"), true);
  equal(readFileSync(path.join(dir, ".env"), "utf8"), "OPENAI_API_KEY=k\n");
});
