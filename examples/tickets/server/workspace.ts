/**
 * The agent's workspace: a flat folder of Markdown files, in memory. No
 * sub-folders, and only .md files. The agent reads, creates, edits and deletes
 * them with its tools (agent/tools.ts); people see and download them on the
 * Files page.
 */
import { HttpError } from "@substation-ai/engine";
import { z } from "zod";

export interface WorkspaceFile {
  name: string;
  content: string;
  updatedAt: string;
}

const files = new Map<string, WorkspaceFile>();

/** A file name: letters, digits, dots, dashes and underscores, ending in .md. No folders. */
export const fileName = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/, 'A file name is one word ending in .md, with no folders, e.g. "summary.md".')
  .describe('The file name, e.g. "summary.md". Files sit in one folder and are all Markdown.');

export const listFiles = () => [...files.values()].sort((a, b) => a.name.localeCompare(b.name));

export function readFile(name: string): WorkspaceFile {
  const found = files.get(name);
  if (!found) throw new HttpError(`No file ${name}. The files are: ${listFiles().map((f) => f.name).join(", ") || "none yet"}. Create it with create_file.`, 404);
  return found;
}

export function createFile(name: string, content: string): WorkspaceFile {
  if (files.has(name)) throw new HttpError(`${name} already exists. Change it with edit_file, or pick another name.`, 409);
  const file = { name, content, updatedAt: new Date().toISOString() };
  files.set(name, file);
  return file;
}

/** Replaces `find` (which must occur exactly once) with `replace`. */
export function editFile(name: string, find: string, replace: string): WorkspaceFile {
  const file = readFile(name);
  const count = file.content.split(find).length - 1;
  if (count !== 1) throw new HttpError(`"${find.slice(0, 60)}" occurs ${count} times in ${name}. Quote a passage that occurs exactly once (read_file shows the text).`, 400);
  return Object.assign(file, { content: file.content.replace(find, () => replace), updatedAt: new Date().toISOString() });
}

export function deleteFile(name: string): void {
  readFile(name);
  files.delete(name);
}

createFile(
  "feedback.md",
  `# Customer feedback, last month

- "The CSV export saves me an hour every Monday." (Finance, Nordlys)
- "Search is slow when I have more than a few hundred tickets." (Support lead, Fjord Bikes)
- "I couldn't log in on Safari, Chrome works fine." (Office manager, Kaffebar)
- "Exporting to CSV is great, but the dates come out in US format." (Accountant, Nordlys)
- "Please make search faster, it's the thing I use most." (Ops, Polar Freight)
- "Safari shows a blank page after I sign in." (Designer, Studio Lyng)
`,
);
