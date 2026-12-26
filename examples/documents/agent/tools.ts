/**
 * The agent's modules from @substation-ai/kits, on this app's data: the tools it
 * calls (with their policies), what it reads and what triggers it. The
 * agent's edits wait for a person to accept them, unless the comment that
 * tagged it asked for direct edits.
 */
import { commentThreads, textDocuments } from "@substation-ai/kits";
import { documents, threads } from "../server/db.js";

export const comments = commentThreads(threads, { documents });
export const docs = textDocuments(documents, { docOf: comments.docOf, fallback: comments.editMode });
