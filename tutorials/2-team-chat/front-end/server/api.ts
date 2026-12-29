/** The app's own server: a normal Express server. It keeps the messages in a file; a real app uses a database. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import express from "express";

const file = "data/messages.json";

/** All messages in the chat, oldest first. */
export function getMessages(): { author: string; text: string }[] {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
}

export function addMessage(author: string, text: string) {
  mkdirSync("data", { recursive: true });
  writeFileSync(file, JSON.stringify([...getMessages(), { author, text }], null, 2));
}

/** Books a table. There is no real restaurant: it only writes in the chat. */
export function bookTable(day: string, people: number) {
  addMessage("Restaurant", `Booked: ${day}, a table for ${people} people.`);
}

export const api = express();
api.use("/api", express.json());
api.get("/api/messages", (_req, res) => void res.json(getMessages()));
api.post("/api/messages", (req, res) => {
  addMessage("You", String(req.body.text));
  res.json({ saved: true });
});
