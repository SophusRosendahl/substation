/**
 * The agent's modules from @substation/kits, on this app's data: the tools it
 * calls (with their policies), what it reads and what triggers it. Approval
 * rules from the Rules page decide propose_edit; where none applies, a comment
 * that asked for direct edits applies them, any other is a suggestion.
 */
import { commentThreads, taskTracker, textDocuments } from "@substation/kits";
import { documents, rules, taskStore, threads } from "./db.js";
import { people } from "./seed.js";

export const comments = commentThreads(threads, { documents });
export const docs = textDocuments(documents, { docOf: comments.docOf, rules: (docId) => rules.where((r) => r.docId === docId), fallback: comments.editMode });
export const tasks = taskTracker(taskStore, { people });
