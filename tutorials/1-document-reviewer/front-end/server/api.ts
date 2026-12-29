/** The app's own server: a normal Express server. It keeps everything in memory; a real app uses a database. */
import express from "express";
import { contract } from "./contract";

const comments: { author: string; text: string }[] = [];

/** The contract, with its comments. */
export const getContract = () => ({ ...contract, comments });

export function addComment(author: string, text: string) {
  comments.push({ author, text });
}

/** Replaces some words in the contract. */
export function changeText(find: string, replace: string) {
  const section = contract.sections.find((s) => s.text.includes(find));
  if (!section) throw new Error("These words are not in the contract. Copy them exactly.");
  section.text = section.text.replace(find, () => replace);
}

export const api = express();
api.use("/api", express.json());
api.get("/api/contract", (_req, res) => void res.json(getContract()));
api.post("/api/comments", (req, res) => {
  addComment("You", String(req.body.text));
  res.json({ saved: true });
});
