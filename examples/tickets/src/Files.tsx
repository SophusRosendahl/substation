import { useState } from "react";
import { api, useLoad, type WorkspaceFile } from "./api";

/** Saves the file on the person's computer. */
function download(file: WorkspaceFile) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([file.content], { type: "text/markdown" })), download: file.name });
  a.click();
  URL.revokeObjectURL(a.href);
}

/** The agent's workspace: one folder of Markdown files. People read and download them; the agent writes them. */
export function Files({ open: first }: { open?: string | undefined }) {
  const [files, , error] = useLoad(api.files);
  const [open, setOpen] = useState(first);
  const file = files?.find((f) => f.name === open) ?? files?.[0];
  return (
    <div className="files">
      <header>
        <h1>Agent's files</h1>
        <p className="hint">The agent keeps its work here. On your machine it is the folder <code>examples/tickets/data/files</code>.</p>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="files-body">
        <ul aria-label="Files">
          {files?.map((f) => (
            <li key={f.name}>
              <button aria-current={f.name === file?.name} onClick={() => setOpen(f.name)} data-testid="file">
                📄 {f.name}
                <small>{new Date(f.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>
              </button>
            </li>
          ))}
          {files && !files.length && <li className="empty">No files yet.</li>}
        </ul>
        {file && (
          <article className="file-view">
            <div className="file-top">
              <b>{file.name}</b>
              <span className="spacer" />
              <button className="primary" onClick={() => download(file)} data-testid="download">Download</button>
            </div>
            <pre data-testid="file-content">{file.content}</pre>
          </article>
        )}
      </div>
    </div>
  );
}
