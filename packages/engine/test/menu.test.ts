/** The terminal menu: which option the keys choose. */
import { equal, match, rejects } from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { choose } from "../src/menu.js";

const UP = "\x1b[A";
const DOWN = "\x1b[B";
/** Presses the keys, each in a chunk of its own; returns the choice and what was drawn. */
async function press(keys: string[], columns = 80) {
  const raw: boolean[] = [];
  const input = Object.assign(new PassThrough(), { setRawMode: (on: boolean) => void raw.push(on) }) as unknown as NodeJS.ReadStream;
  let shown = "";
  const choice = choose("Which?", [{ name: "One" }, { name: "Two", note: "a note that is much too long for this line" }, { name: "Three" }], input, { columns, write: (text: string) => ((shown += text), true) } as NodeJS.WriteStream);
  for (const key of keys) (input as unknown as PassThrough).write(key);
  const result = await choice.finally(() => equal(raw.join(), "true,false", "the terminal is given back"));
  return { name: result.name, shown: shown.replace(/\x1b\[[\d;?]*[A-Za-z]/g, "") };
}

test("menu: Enter takes the first option, the arrows move and wrap around", async () => {
  equal((await press(["\r"])).name, "One");
  equal((await press([DOWN, "\r"])).name, "Two");
  equal((await press([DOWN, DOWN, UP, "\r"])).name, "Two");
  equal((await press([UP, "\r"])).name, "Three");
  equal((await press([DOWN + DOWN + "\r"])).name, "Three", "keys that arrive together");
});

test("menu: ends as one line with the answer, and never draws a line wider than the terminal", async () => {
  const { shown } = await press([DOWN, "\r"], 30);
  match(shown, /■ Which\? Two\s+$/);
  for (const line of shown.split("\n")) equal(line.length < 30, true, line);
});

test("menu: Ctrl+C stops, and gives the terminal back", async () => {
  await rejects(press(["\x03"]), /cancelled/);
});
