import { useEffect, useState } from "react";
import { getRemotes, gitAction, type Remote } from "../../api/git";
import { Button } from "../../design-system/button";
import { Input } from "../../design-system/input";
import { useRepository } from "./repository-context";

/** The repository's remotes: add, rename, change URL, remove (spec.md US5). */
export function RemotesPanel() {
  const { projectId, version, act, busy } = useRepository();
  const [remotes, setRemotes] = useState<Remote[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({ name: "", url: "" });
  const [editing, setEditing] = useState<{ original: string; name: string; url: string } | null>(null);

  useEffect(() => {
    getRemotes(projectId).then(setRemotes, (e: Error) => setError(e.message));
  }, [projectId, version]);

  async function add() {
    await act(`Add remote ${draft.name}`, () => gitAction(projectId, "POST", "/remotes", draft));
    setDraft({ name: "", url: "" });
  }

  async function save() {
    if (!editing) return;
    const remote = remotes?.find((r) => r.name === editing.original);
    const change: Record<string, string> = {};
    if (editing.url !== remote?.fetchUrl) change.url = editing.url;
    if (editing.name !== editing.original) change.newName = editing.name;
    if (Object.keys(change).length > 0) {
      await act(`Update remote ${editing.original}`, () => gitAction(projectId, "PUT", `/remotes/${encodeURIComponent(editing.original)}`, change));
    }
    setEditing(null);
  }

  if (error) return <p className="text-sm text-status-danger">Could not read remotes: {error}</p>;
  if (!remotes) return <p className="text-sm text-text-muted">Loading remotes…</p>;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
      {remotes.length === 0 ? (
        <p className="rounded-md border border-dashed border-canvas-border p-4 text-sm text-text-muted">This repository has no remotes.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-canvas-border rounded-md border border-canvas-border" aria-label="Remotes">
          {remotes.map((remote) =>
            editing?.original === remote.name ? (
              <li key={remote.name} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} aria-label="Remote name" className="h-8 w-40 font-mono" />
                <Input value={editing.url} onChange={(e) => setEditing({ ...editing, url: e.target.value })} aria-label="Remote URL" className="h-8 min-w-0 flex-1 font-mono" />
                <Button size="sm" disabled={busy} onClick={() => void save()}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
              </li>
            ) : (
              <li key={remote.name} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                <span className="font-mono text-text">{remote.name}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-text-muted" title={remote.fetchUrl ?? ""}>
                  {remote.fetchUrl}
                  {remote.pushUrl && remote.pushUrl !== remote.fetchUrl && ` (push: ${remote.pushUrl})`}
                </span>
                <Button size="sm" variant="ghost" onClick={() => setEditing({ original: remote.name, name: remote.name, url: remote.fetchUrl ?? "" })}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    act(
                      `Remove remote ${remote.name}`,
                      (confirm) => gitAction(projectId, "DELETE", `/remotes/${encodeURIComponent(remote.name)}${confirm ? "?confirm=true" : ""}`),
                      { explanation: "Removing a remote also removes its remote-tracking branches:", confirmLabel: "Remove" },
                    )
                  }
                >
                  Remove
                </Button>
              </li>
            ),
          )}
        </ul>
      )}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="origin" aria-label="New remote name" className="h-8 w-40 font-mono" />
        <Input value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder="https://… or git@…" aria-label="New remote URL" className="h-8 min-w-0 flex-1 font-mono" />
        <Button size="sm" type="submit" disabled={busy || !draft.name.trim() || !draft.url.trim()}>
          Add remote
        </Button>
      </form>
    </div>
  );
}
