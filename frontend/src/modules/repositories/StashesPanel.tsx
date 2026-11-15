import { useEffect, useState } from "react";
import { getStashes, gitAction, type Stash } from "../../api/git";
import { Button } from "../../design-system/button";
import { Input } from "../../design-system/input";
import { useRepository } from "./repository-context";

/** Stash the working tree's changes and bring them back (spec.md US5). */
export function StashesPanel() {
  const { projectId, status, version, act, busy } = useRepository();
  const [stashes, setStashes] = useState<Stash[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [includeUntracked, setIncludeUntracked] = useState(false);

  useEffect(() => {
    getStashes(projectId).then(setStashes, (e: Error) => setError(e.message));
  }, [projectId, version]);

  async function stash() {
    await act("Stash changes", () => gitAction(projectId, "POST", "/stashes", { message, includeUntracked }));
    setMessage("");
  }

  if (error) return <p className="text-sm text-status-danger">Could not read stashes: {error}</p>;
  if (!stashes) return <p className="text-sm text-text-muted">Loading stashes…</p>;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void stash();
        }}
      >
        <Input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Message (optional)" aria-label="Stash message" className="h-8 w-72" />
        <label className="flex items-center gap-1.5 text-sm text-text-muted">
          <input type="checkbox" checked={includeUntracked} onChange={(e) => setIncludeUntracked(e.target.checked)} />
          Include untracked files
        </label>
        <Button size="sm" type="submit" disabled={busy || status.files.length === 0}>
          Stash changes
        </Button>
      </form>

      {stashes.length === 0 ? (
        <p className="rounded-md border border-dashed border-canvas-border p-4 text-sm text-text-muted">No stashes.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-canvas-border rounded-md border border-canvas-border" aria-label="Stashes">
          {stashes.map((s) => (
            <li key={s.index} className="flex items-center gap-2 px-3 py-1.5 text-sm">
              <span className="font-mono text-xs text-text-faint">stash@{`{${s.index}}`}</span>
              <span className="min-w-0 flex-1 truncate text-text">{s.message}</span>
              <span className="text-xs text-text-faint">{new Date(s.createdAt).toLocaleString()}</span>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`Apply stash ${s.index}`, () => gitAction(projectId, "POST", `/stashes/${s.index}/apply`, {}))}>
                Apply
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`Pop stash ${s.index}`, () => gitAction(projectId, "POST", `/stashes/${s.index}/apply`, { pop: true }))}>
                Pop
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  act(`Drop stash ${s.index}`, (confirm) => gitAction(projectId, "DELETE", `/stashes/${s.index}${confirm ? "?confirm=true" : ""}`), {
                    explanation: "Dropping a stash deletes the changes it holds:",
                    confirmLabel: "Drop",
                  })
                }
              >
                Drop
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
