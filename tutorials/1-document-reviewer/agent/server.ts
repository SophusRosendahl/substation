import { defineInteraction, defineResolver, defineTool, Substation } from "@substation-ai/engine";
import { z } from "zod";
import { addComment, api, changeText, getContract } from "./server/api";

// Tool 1: suggest a change to the contract.
const changeTool = defineTool({
  name: "change_text",
  description: "Replace some words in the contract.",
  input: z.object({ find: z.string(), replace: z.string() }),
  target: () => "contract:northwind",
  policy: "propose",
  execute: ({ find, replace }) => changeText(find, replace),
});

// Tool 2: write a comment back.
const replyTool = defineTool({
  name: "reply",
  description: "Write a short comment to the person.",
  input: z.object({ text: z.string() }),
  target: () => "contract:northwind",
  policy: "auto",
  execute: ({ text }) => addComment("Agent", text),
});

// What the agent reads: the contract, with its comments.
const readContract = defineResolver({ name: "contract", resolve: getContract });

// When the agent acts.
const onComment = defineInteraction({
  name: "contract.comment",
  trigger: { on: "contract.commented", when: (event) => event.meta?.mentionsAgent === true },
  context: [readContract],
  tools: [changeTool, replyTool],
  instructions: "Do what the newest comment with @agent asks. Then reply in one short sentence.",
});

// Creates a Substation for your app, with an agent.
const station = new Substation({
  api,
  harness: "pi",
  model: "mock",
  interactions: [onComment],
});

// Starts your app.
await station.serve({ app: "." });
