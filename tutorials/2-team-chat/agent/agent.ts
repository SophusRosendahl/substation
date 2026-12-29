import { defineInteraction, defineResolver, defineTool } from "@substation-ai/engine";
import { z } from "zod";
import { addMessage, bookTable, getMessages } from "./server/api";

// Tool 1: book a table.
const bookTool = defineTool({
  name: "book_table",
  description: "Book a table at the restaurant.",
  input: z.object({ day: z.string(), people: z.number() }),
  target: () => "chat:team",
  policy: "auto",
  execute: ({ day, people }) => bookTable(day, people),
});

// Tool 2: write in the chat.
const postTool = defineTool({
  name: "post_message",
  description: "Write a short message in the chat.",
  input: z.object({ text: z.string() }),
  target: () => "chat:team",
  policy: "auto",
  execute: ({ text }) => addMessage("Agent", text),
});

// What the agent reads: the messages in the chat.
const readChat = defineResolver({ name: "chat", resolve: getMessages });

// When the agent acts.
export const onMessage = defineInteraction({
  name: "chat.message",
  trigger: { on: "chat.posted", when: (event) => event.meta?.mentionsAgent === true },
  context: [readChat],
  tools: [bookTool, postTool],
  instructions: "Do what the newest message with @agent asks. If you miss something, ask. Then reply in one short sentence.",
});
