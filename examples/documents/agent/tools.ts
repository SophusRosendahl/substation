/**
 * The agent's modules from @substation-ai/kits, on this app's data: the tools it
 * calls (with their policies), what it reads and what triggers it. The
 * agent's edits always wait for a person to accept them: `textDocuments`
 * proposes every edit no rule covers, and this app sets no rules.
 */
import { commentThreads, textDocuments } from "@substation-ai/kits";
import { documents, threads } from "../server/db.js";

export const comments = commentThreads(threads, { documents });
export const docs = textDocuments(documents, { docOf: comments.docOf });
