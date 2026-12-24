/**
 * The agent's modules from @substation-ai/kits, on this app's data: the tools it
 * calls (with their policies), what it reads and what triggers it. Approval
 * rules from the Rules page decide propose_edit; where none applies, a comment
 * that asked for direct edits applies them, any other is a suggestion.
 */
import { commentThreads, textDocuments } from "@substation-ai/kits";
import { documents, rules, threads } from "../server/db.js";

export const comments = commentThreads(threads, { documents });
export const docs = textDocuments(documents, { docOf: comments.docOf, rules: (docId) => rules.where((r) => r.docId === docId), fallback: comments.editMode });
