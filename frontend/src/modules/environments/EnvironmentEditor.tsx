import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { listProjects, type Project } from "../../api/projects";
import {
  createProfile,
  deleteProfile,
  exportDotenvUrl,
  getProfileVariables,
  importDotenv,
  listProfiles,
  replaceProfileVariables,
  resolveEnvironment,
  setActiveProfile,
  type EnvironmentProfile,
  type EnvironmentProfileKind,
  type EnvironmentVariable,
  type ImportPreview,
  type ResolveResult,
} from "../../api/environments";
import { Button } from "../../design-system/button";
import { Input } from "../../design-system/input";
import { Badge } from "../../design-system/badge";
import { Table, TableCell, TableHead, TableRow } from "../../design-system/table";

const KINDS: EnvironmentProfileKind[] = ["development", "testing", "staging", "production", "custom"];

export function EnvironmentEditor() {
  const [searchParams, setSearchParams] = useSearchParams();
  const projectId = searchParams.get("project");
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => {
    listProjects().then(setProjects);
  }, []);

  if (!projectId) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-text-muted">Choose a project to manage its environment profiles:</p>
        <select
          className="h-8 w-64 rounded-md border border-canvas-border bg-canvas-subtle px-2 text-sm text-text"
          onChange={(e) => setSearchParams({ project: e.target.value })}
          defaultValue=""
        >
          <option value="" disabled>
            Select a project…
          </option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return <ProjectEnvironment projectId={Number(projectId)} />;
}

function ProjectEnvironment({ projectId }: { projectId: number }) {
  const [profiles, setProfiles] = useState<EnvironmentProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<number | null>(null);
  const [newProfileName, setNewProfileName] = useState("");
  const [newProfileKind, setNewProfileKind] = useState<EnvironmentProfileKind>("development");

  async function refreshProfiles() {
    const list = await listProfiles(projectId);
    setProfiles(list);
    if (!selectedProfileId && list.length) setSelectedProfileId(list[0].id);
  }

  useEffect(() => {
    refreshProfiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function handleCreateProfile() {
    if (!newProfileName.trim()) return;
    await createProfile(projectId, newProfileName.trim(), newProfileKind);
    setNewProfileName("");
    await refreshProfiles();
  }

  async function handleActivate(id: number) {
    await setActiveProfile(projectId, id);
    await refreshProfiles();
  }

  async function handleDeleteProfile(id: number) {
    await deleteProfile(id);
    if (selectedProfileId === id) setSelectedProfileId(null);
    await refreshProfiles();
  }

  return (
    <div className="flex h-full gap-4">
      <aside className="w-56 shrink-0 border-r border-canvas-border pr-3">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-text-faint">Profiles</p>
        <ul className="flex flex-col gap-1">
          {profiles.map((profile) => (
            <li key={profile.id}>
              <button
                type="button"
                onClick={() => setSelectedProfileId(profile.id)}
                className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-sm ${
                  selectedProfileId === profile.id
                    ? "bg-accent-muted text-text"
                    : "text-text-muted hover:bg-canvas-raised"
                }`}
              >
                <span>{profile.name}</span>
                {profile.isActive && <Badge tone="success">active</Badge>}
              </button>
            </li>
          ))}
        </ul>

        <div className="mt-3 flex flex-col gap-2">
          <Input
            placeholder="New profile name"
            value={newProfileName}
            onChange={(e) => setNewProfileName(e.target.value)}
          />
          <select
            value={newProfileKind}
            onChange={(e) => setNewProfileKind(e.target.value as EnvironmentProfileKind)}
            className="h-8 rounded-md border border-canvas-border bg-canvas-subtle px-2 text-sm text-text"
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <Button size="sm" onClick={handleCreateProfile}>
            Add profile
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {selectedProfileId ? (
          <ProfilePanel
            projectId={projectId}
            profile={profiles.find((p) => p.id === selectedProfileId)!}
            onActivate={() => handleActivate(selectedProfileId)}
            onDelete={() => handleDeleteProfile(selectedProfileId)}
          />
        ) : (
          <p className="text-text-muted">No profile selected. Create one to get started.</p>
        )}

        <ResolvePreview projectId={projectId} />
      </div>
    </div>
  );
}

function ProfilePanel({
  projectId,
  profile,
  onActivate,
  onDelete,
}: {
  projectId: number;
  profile: EnvironmentProfile;
  onActivate: () => void;
  onDelete: () => void;
}) {
  const [variables, setVariables] = useState<EnvironmentVariable[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [importText, setImportText] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [conflictResolutions, setConflictResolutions] = useState<Record<string, "keep" | "incoming">>({});

  async function refresh(reveal = revealed) {
    setVariables(await getProfileVariables(profile.id, reveal));
  }

  useEffect(() => {
    refresh(false);
    setRevealed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  function updateVar(index: number, patch: Partial<EnvironmentVariable>) {
    setVariables((vars) => vars.map((v, i) => (i === index ? { ...v, ...patch } : v)));
  }

  function addVar() {
    setVariables((vars) => [...vars, { key: "", value: "", isRequired: false, isSecret: false }]);
  }

  async function save() {
    const cleaned = variables.filter((v) => v.key.trim());
    const stored = await replaceProfileVariables(profile.id, cleaned);
    setVariables(stored);
  }

  async function runImportPreview() {
    const result = await importDotenv(profile.id, importText);
    setPreview(result);
    const defaults: Record<string, "keep" | "incoming"> = {};
    for (const c of result.conflicts) defaults[c.key] = "incoming";
    setConflictResolutions(defaults);
  }

  async function applyImport() {
    if (!preview) return;
    const merged = new Map(variables.map((v) => [v.key, v]));
    for (const addition of preview.additions) {
      merged.set(addition.key, { key: addition.key, value: addition.value, isRequired: false, isSecret: false });
    }
    for (const conflict of preview.conflicts) {
      const choice = conflictResolutions[conflict.key] ?? "incoming";
      const value = choice === "incoming" ? conflict.incomingValue : conflict.existingValue;
      const existing = merged.get(conflict.key);
      merged.set(conflict.key, { ...(existing ?? { key: conflict.key, isRequired: false, isSecret: false }), value });
    }
    const stored = await replaceProfileVariables(profile.id, Array.from(merged.values()));
    setVariables(stored);
    setPreview(null);
    setImportText("");
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-text">{profile.name}</h2>
        <div className="flex gap-2">
          {!profile.isActive && (
            <Button size="sm" variant="secondary" onClick={onActivate}>
              Set active
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => refresh(!revealed).then(() => setRevealed(!revealed))}>
            {revealed ? "Hide secrets" : "Reveal secrets"}
          </Button>
          <a href={exportDotenvUrl(profile.id)} download={`${profile.name}.env`}>
            <Button size="sm" variant="secondary">
              Export .env
            </Button>
          </a>
          <Button size="sm" variant="danger" onClick={onDelete}>
            Delete profile
          </Button>
        </div>
      </div>

      <Table>
        <thead>
          <TableRow>
            <TableHead>Key</TableHead>
            <TableHead>Value</TableHead>
            <TableHead>Required</TableHead>
            <TableHead>Secret</TableHead>
          </TableRow>
        </thead>
        <tbody>
          {variables.map((v, i) => (
            <TableRow key={i}>
              <TableCell>
                <Input value={v.key} onChange={(e) => updateVar(i, { key: e.target.value })} />
              </TableCell>
              <TableCell>
                <Input
                  type={v.isSecret && !revealed ? "password" : "text"}
                  value={v.value}
                  onChange={(e) => updateVar(i, { value: e.target.value })}
                />
              </TableCell>
              <TableCell>
                <input
                  type="checkbox"
                  checked={v.isRequired}
                  onChange={(e) => updateVar(i, { isRequired: e.target.checked })}
                />
              </TableCell>
              <TableCell>
                <input
                  type="checkbox"
                  checked={v.isSecret}
                  onChange={(e) => updateVar(i, { isSecret: e.target.checked })}
                />
              </TableCell>
            </TableRow>
          ))}
        </tbody>
      </Table>

      <div className="flex gap-2">
        <Button size="sm" variant="secondary" onClick={addVar}>
          + Add variable
        </Button>
        <Button size="sm" onClick={save}>
          Save variables
        </Button>
      </div>

      <div className="rounded-md border border-canvas-border bg-canvas-subtle p-3">
        <p className="mb-2 text-sm font-medium text-text">Import .env</p>
        <textarea
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder="KEY=value"
          className="h-20 w-full rounded-md border border-canvas-border bg-canvas-subtle p-2 font-mono text-xs text-text"
        />
        <Button size="sm" className="mt-2" onClick={runImportPreview} disabled={!importText.trim()}>
          Preview import
        </Button>

        {preview && (
          <div className="mt-3 flex flex-col gap-2 text-sm">
            {preview.additions.length > 0 && (
              <p className="text-text-muted">{preview.additions.length} new variable(s) will be added.</p>
            )}
            {preview.conflicts.map((c) => (
              <div key={c.key} className="flex items-center gap-2">
                <span className="w-32 truncate text-text">{c.key}</span>
                <select
                  value={conflictResolutions[c.key] ?? "incoming"}
                  onChange={(e) =>
                    setConflictResolutions((r) => ({ ...r, [c.key]: e.target.value as "keep" | "incoming" }))
                  }
                  className="h-7 rounded-md border border-canvas-border bg-canvas-subtle px-1 text-xs text-text"
                >
                  <option value="keep">Keep existing ({c.existingValue})</option>
                  <option value="incoming">Use imported ({c.incomingValue})</option>
                </select>
              </div>
            ))}
            <Button size="sm" onClick={applyImport}>
              Apply import
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function ResolvePreview({ projectId }: { projectId: number }) {
  const [result, setResult] = useState<ResolveResult | null>(null);

  async function refresh() {
    setResult(await resolveEnvironment(projectId));
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const missing = useMemo(() => result?.missingRequired ?? [], [result]);

  if (!result) return null;

  return (
    <div className="rounded-md border border-canvas-border bg-canvas-subtle p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-medium text-text">Effective configuration</p>
        <Button size="sm" variant="ghost" onClick={refresh}>
          Refresh
        </Button>
      </div>
      {missing.length > 0 && (
        <p className="mb-2 text-sm text-status-warning">Missing required: {missing.join(", ")}</p>
      )}
      <Table>
        <thead>
          <TableRow>
            <TableHead>Key</TableHead>
            <TableHead>Value</TableHead>
            <TableHead>Source</TableHead>
          </TableRow>
        </thead>
        <tbody>
          {result.effective.map((v) => (
            <TableRow key={v.key}>
              <TableCell>{v.key}</TableCell>
              <TableCell>{v.value}</TableCell>
              <TableCell>
                <Badge tone={v.source === "override" ? "info" : "neutral"}>{v.source}</Badge>
              </TableCell>
            </TableRow>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
