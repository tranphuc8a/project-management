import { useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import {
  deleteProject,
  getProject,
  reDetectProject,
  updateProject,
  type DetectResponse,
  type Project,
} from "../../api/projects";
import { Button } from "../../design-system/button";
import { Input } from "../../design-system/input";
import { Badge } from "../../design-system/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../design-system/dialog";
import { ActionsPanel } from "../executions/ActionsPanel";

export function ProjectDetailScreen() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [project, setProject] = useState<Project | null>(null);
  const [draft, setDraft] = useState<Partial<Project>>({});
  const [tagsText, setTagsText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [reDetectResult, setReDetectResult] = useState<DetectResponse | null>(null);

  useEffect(() => {
    if (!id) return;
    getProject(Number(id)).then((p) => {
      setProject(p);
      setDraft(p);
      setTagsText(p.tags.join(", "));
    });
  }, [id]);

  function field<K extends keyof Project>(key: K, value: Project[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  async function save() {
    if (!project) return;
    setSaving(true);
    setError(null);
    try {
      const tags = tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const updated = await updateProject(project.id, { ...draft, tags });
      setProject(updated);
      setDraft(updated);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!project) return;
    await deleteProject(project.id);
    navigate("/projects");
  }

  async function runReDetect() {
    if (!project) return;
    const result = await reDetectProject(project.id);
    setReDetectResult(result);
  }

  function applyReDetectField<K extends keyof Project>(key: K, value: Project[K]) {
    field(key, value);
  }

  if (!project) return <div className="text-text-muted">Loading…</div>;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex max-w-2xl items-center justify-between">
        <h1 className="text-lg font-semibold text-text">{project.name}</h1>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={runReDetect}>
            Re-detect
          </Button>
          <Button variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>
            Delete
          </Button>
        </div>
      </div>

      {project.workingDirectoryMissing && (
        <Badge tone="danger">Working directory not found on disk</Badge>
      )}

      <ActionsPanel projectId={project.id} />

      <section className="flex max-w-2xl flex-col gap-4" aria-labelledby="details-heading">
      <h2 id="details-heading" className="text-base font-semibold text-text">
        Details
      </h2>

      {reDetectResult && (
        <div className="rounded-md border border-canvas-border bg-canvas-subtle p-2 text-sm">
          <p className="mb-1 font-medium text-text">Re-detected values (review before applying):</p>
          {reDetectResult.candidates.map((c) => (
            <div key={c.ecosystem} className="flex items-center justify-between gap-2 py-0.5">
              <span className="text-text-muted">
                {c.projectType} — {c.language ?? "—"} {c.framework ? `· ${c.framework}` : ""}
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  applyReDetectField("projectType", c.projectType);
                  applyReDetectField("language", c.language);
                  applyReDetectField("framework", c.framework);
                }}
              >
                Apply
              </Button>
            </div>
          ))}
          {reDetectResult.git && (
            <div className="flex items-center justify-between gap-2 py-0.5">
              <span className="text-text-muted">
                Branch: {reDetectResult.git.defaultBranch ?? "—"}, Remote:{" "}
                {reDetectResult.git.gitRemoteUrl ?? "—"}
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  applyReDetectField("defaultBranch", reDetectResult.git!.defaultBranch);
                  applyReDetectField("gitRemoteUrl", reDetectResult.git!.gitRemoteUrl);
                }}
              >
                Apply
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <LabeledInput label="Name" value={draft.name ?? ""} onChange={(v) => field("name", v)} />
        <LabeledInput
          label="Default branch"
          value={draft.defaultBranch ?? ""}
          onChange={(v) => field("defaultBranch", v)}
        />
        <LabeledInput
          label="Description"
          value={draft.description ?? ""}
          onChange={(v) => field("description", v)}
          span2
        />
        <LabeledInput
          label="Repository path"
          value={draft.repositoryPath ?? ""}
          onChange={(v) => field("repositoryPath", v)}
          span2
        />
        <LabeledInput
          label="Git remote URL"
          value={draft.gitRemoteUrl ?? ""}
          onChange={(v) => field("gitRemoteUrl", v)}
          span2
        />
        <LabeledInput
          label="Working directory"
          value={draft.workingDirectory ?? ""}
          onChange={(v) => field("workingDirectory", v)}
          span2
        />
        <LabeledInput
          label="Project type"
          value={draft.projectType ?? ""}
          onChange={(v) => field("projectType", v)}
        />
        <LabeledInput label="Language" value={draft.language ?? ""} onChange={(v) => field("language", v)} />
        <LabeledInput
          label="Framework"
          value={draft.framework ?? ""}
          onChange={(v) => field("framework", v)}
        />
        <LabeledInput
          label="Default port"
          value={draft.defaultPort?.toString() ?? ""}
          onChange={(v) => field("defaultPort", v ? Number(v) : null)}
        />
        <LabeledInput
          label="Default build command"
          value={draft.defaultBuildCommand ?? ""}
          onChange={(v) => field("defaultBuildCommand", v)}
          span2
        />
        <LabeledInput
          label="Default run command"
          value={draft.defaultRunCommand ?? ""}
          onChange={(v) => field("defaultRunCommand", v)}
          span2
        />
        <LabeledInput label="Tags (comma separated)" value={tagsText} onChange={setTagsText} span2 />
      </div>

      <div className="flex items-center gap-4">
        <Link to={`/environments?project=${project.id}`} className="text-sm text-accent hover:underline">
          Manage environment profiles →
        </Link>
        <Link to={`/repositories/${project.id}`} className="text-sm text-accent hover:underline">
          Repository: changes, history, branches →
        </Link>
      </div>

      {error && <p className="text-sm text-status-danger">{error}</p>}

      <div>
        <Button onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
      </section>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogTitle>Delete "{project.name}"?</DialogTitle>
          <DialogDescription>
            This also deletes its actions, their execution history, its environment profiles, and its
            terminal profiles. This cannot be undone.
          </DialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" onClick={confirmDelete}>
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LabeledInput({
  label,
  value,
  onChange,
  span2,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  span2?: boolean;
}) {
  return (
    <label className={`text-sm text-text-muted ${span2 ? "col-span-2" : ""}`}>
      {label}
      <Input value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 w-full" />
    </label>
  );
}
