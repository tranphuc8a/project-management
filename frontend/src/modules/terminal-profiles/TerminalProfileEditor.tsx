import { useEffect, useState } from "react";
import {
  SHELL_OPTIONS,
  createTerminalProfile,
  deleteTerminalProfile,
  listTerminalProfiles,
  updateTerminalProfile,
  type TerminalProfile,
  type TerminalProfileInput,
  type TerminalShellId,
} from "../../api/terminalProfiles";
import { Button } from "../../design-system/button";
import { Input } from "../../design-system/input";
import { Badge } from "../../design-system/badge";

const EMPTY_DRAFT: TerminalProfileInput = {
  name: "",
  shell: "powershell" as TerminalShellId,
  executable: null,
  arguments: [],
  workingDirectory: null,
  envVars: {},
  startupCommand: null,
  fontFamily: "JetBrains Mono",
  fontSize: 14,
  theme: "dark",
  projectId: null,
};

export function TerminalProfileEditor({ onProfilesChanged }: { onProfilesChanged?: () => void }) {
  const [profiles, setProfiles] = useState<TerminalProfile[]>([]);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setProfiles(await listTerminalProfiles());
    onProfilesChanged?.();
  }

  useEffect(() => {
    refresh();
  }, []);

  function startEdit(profile: TerminalProfile) {
    setEditingId(profile.id);
    setDraft({ ...profile });
  }

  function startNew() {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
  }

  async function save() {
    setError(null);
    try {
      if (editingId) {
        await updateTerminalProfile(editingId, draft);
      } else {
        await createTerminalProfile(draft);
      }
      startNew();
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(id: number) {
    await deleteTerminalProfile(id);
    if (editingId === id) startNew();
    await refresh();
  }

  return (
    <div className="flex gap-6">
      <div className="w-64 shrink-0">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-text-faint">
          Terminal profiles
        </p>
        <ul className="flex flex-col gap-1">
          {profiles.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => startEdit(p)}
                className={`flex-1 rounded-md px-2 py-1 text-left text-sm ${
                  editingId === p.id ? "bg-accent-muted text-text" : "text-text-muted hover:bg-canvas-raised"
                }`}
              >
                {p.name}
                {!p.shellAvailable && (
                  <Badge tone="warning" className="ml-2">
                    shell not found
                  </Badge>
                )}
              </button>
              <Button variant="ghost" size="icon" aria-label="Delete" onClick={() => remove(p.id)}>
                ×
              </Button>
            </li>
          ))}
        </ul>
        <Button size="sm" variant="secondary" className="mt-3" onClick={startNew}>
          + New profile
        </Button>
      </div>

      <div className="flex max-w-md flex-1 flex-col gap-3">
        <label className="text-sm text-text-muted">
          Name
          <Input
            value={draft.name}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            className="mt-1 w-full"
          />
        </label>
        <label className="text-sm text-text-muted">
          Shell
          <select
            value={draft.shell}
            onChange={(e) => setDraft((d) => ({ ...d, shell: e.target.value as TerminalShellId }))}
            className="mt-1 h-8 w-full rounded-md border border-canvas-border bg-canvas-subtle px-2 text-sm text-text"
          >
            {SHELL_OPTIONS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-text-muted">
          Working directory
          <Input
            value={draft.workingDirectory ?? ""}
            onChange={(e) => setDraft((d) => ({ ...d, workingDirectory: e.target.value || null }))}
            className="mt-1 w-full"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm text-text-muted">
            Font family
            <Input
              value={draft.fontFamily ?? ""}
              onChange={(e) => setDraft((d) => ({ ...d, fontFamily: e.target.value }))}
              className="mt-1 w-full"
            />
          </label>
          <label className="text-sm text-text-muted">
            Font size
            <Input
              type="number"
              value={draft.fontSize ?? 14}
              onChange={(e) => setDraft((d) => ({ ...d, fontSize: Number(e.target.value) }))}
              className="mt-1 w-full"
            />
          </label>
        </div>
        <label className="text-sm text-text-muted">
          Theme
          <Input
            value={draft.theme ?? ""}
            onChange={(e) => setDraft((d) => ({ ...d, theme: e.target.value }))}
            className="mt-1 w-full"
          />
        </label>

        {error && <p className="text-sm text-status-danger">{error}</p>}

        <Button onClick={save} disabled={!draft.name.trim()}>
          {editingId ? "Save changes" : "Create profile"}
        </Button>
      </div>
    </div>
  );
}
