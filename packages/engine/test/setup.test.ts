import { deepEqual, equal } from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { savedKeys, setup, withEnv } from "../src/setup.js";

test("withEnv replaces a variable's line, commented out or not, and keeps the rest", () => {
  const before = "# Set one key.\nANTHROPIC_API_KEY=\n# SUBSTATION_MODEL=anthropic/claude-sonnet-4-6\n";
  equal(withEnv(before, { ANTHROPIC_API_KEY: "k", SUBSTATION_MODEL: "anthropic/x", SUBSTATION_HARNESS: "pi" }),
    "# Set one key.\nANTHROPIC_API_KEY=k\nSUBSTATION_MODEL=anthropic/x\nSUBSTATION_HARNESS=pi\n");
  equal(withEnv("", { SUBSTATION_MODEL: "mock" }), "SUBSTATION_MODEL=mock\n");
});

/** setup puts the choice in the environment for the trial request; each test starts without one. */
beforeEach(() => (delete process.env.SUBSTATION_MODEL, delete process.env.OPENAI_API_KEY));

test("setup asks nothing once .env chooses, nor without a terminal", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "substation-setup-"));
  // node:test runs without a terminal: nothing is asked and nothing is written.
  const none = await setup(dir);
  equal(none.asked, false);
  equal(none.summary.startsWith("No terminal"), true);
  writeFileSync(path.join(dir, ".env"), "OPENAI_API_KEY=k\n");
  const keyed = await setup(dir, async () => undefined);
  equal(keyed.asked, false);
  equal(keyed.failed, undefined);
  equal(keyed.summary.includes("openai/gpt-5.4-mini"), true);
  equal(readFileSync(path.join(dir, ".env"), "utf8"), "OPENAI_API_KEY=k\n");
});

test("a model that does not answer stops the app, with the reason and the fix", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "substation-setup-"));
  writeFileSync(path.join(dir, ".env"), "OPENAI_API_KEY=k\n");
  const result = await setup(dir, async () => "401 invalid key");
  equal(result.failed, true);
  equal(/401 invalid key[^]*remove SUBSTATION_MODEL and the key/.test(result.summary), true);
});

test("a key saved in the app next door is offered; the scripted agent and other projects' keys are not", () => {
  const apps = mkdtempSync(path.join(os.tmpdir(), "substation-apps-"));
  const uses = '{ "dependencies": { "@substation-ai/engine": "0.1.0" } }';
  const next = { mine: [uses, "FIREWORKS_API_KEY=own"], documents: [uses, "SUBSTATION_MODEL=fireworks/typo\nFIREWORKS_API_KEY=k"], quotes: [uses, "SUBSTATION_MODEL=mock"], tickets: [uses, "FIREWORKS_API_KEY=k2"], other: ["{}", "OPENAI_API_KEY=o"] };
  for (const [app, [manifest, env]] of Object.entries(next)) {
    mkdirSync(path.join(apps, app));
    writeFileSync(path.join(apps, app, "package.json"), manifest!);
    writeFileSync(path.join(apps, app, ".env"), env!);
  }
  deepEqual(savedKeys(path.join(apps, "mine")).map((s) => [s.provider.model, s.keys, s.apps]), [["kimi-k3", ["k", "k2"], ["documents", "tickets"]]]);
});
