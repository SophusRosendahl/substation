/**
 * The agent's workspace: a flat folder of Markdown files, `data/files`. No
 * sub-folders, and only .md files. The agent reads, creates, edits and deletes
 * them with its tools (agent/tools.ts); people see and download them on the
 * Files page.
 */
import { HttpError } from "@substation-ai/engine";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

export interface WorkspaceFile {
  name: string;
  content: string;
  updatedAt: string;
}

const folder = path.resolve(process.env.SUBSTATION_DATA_DIR ?? "data", "files");
const isNew = !existsSync(folder);
mkdirSync(folder, { recursive: true });
const load = (name: string): WorkspaceFile => ({ name, content: readFileSync(path.join(folder, name), "utf8"), updatedAt: statSync(path.join(folder, name)).mtime.toISOString() });
const save = (name: string, content: string): WorkspaceFile => (writeFileSync(path.join(folder, name), content), load(name));

/** A file name: letters, digits, dots, dashes and underscores, ending in .md. No folders. */
export const fileName = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/, 'A file name is one word ending in .md, with no folders, e.g. "summary.md".')
  .describe('The file name, e.g. "summary.md". Files sit in one folder and are all Markdown.');

export const listFiles = () => readdirSync(folder).filter((name) => fileName.safeParse(name).success).sort().map(load);

export function readFile(name: string): WorkspaceFile {
  // The name is checked here too: it becomes a path, and the page's requests come this way.
  if (fileName.safeParse(name).success && existsSync(path.join(folder, name))) return load(name);
  throw new HttpError(`No file ${name}. The files are: ${listFiles().map((f) => f.name).join(", ") || "none yet"}. Create it with create_file.`, 404);
}

export function createFile(name: string, content: string): WorkspaceFile {
  if (listFiles().some((f) => f.name === name)) throw new HttpError(`${name} already exists. Change it with edit_file, or pick another name.`, 409);
  return save(fileName.parse(name), content);
}

/** Replaces `find` (which must occur exactly once) with `replace`. */
export function editFile(name: string, find: string, replace: string): WorkspaceFile {
  const file = readFile(name);
  const count = file.content.split(find).length - 1;
  if (count !== 1) throw new HttpError(`"${find.slice(0, 60)}" occurs ${count} times in ${name}. Quote a passage that occurs exactly once (read_file shows the text).`, 400);
  return save(name, file.content.replace(find, () => replace));
}

export function deleteFile(name: string): void {
  readFile(name);
  rmSync(path.join(folder, name));
}

if (isNew) createFile(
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
