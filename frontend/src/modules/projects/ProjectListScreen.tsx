import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { createProject, listProjects, updateProject, type Project } from "../../api/projects";
import { Button } from "../../design-system/button";
import { Input } from "../../design-system/input";
import { Badge } from "../../design-system/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../design-system/dialog";
import { ImportProjectDialog } from "./ImportProjectDialog";

type ViewMode = "grid" | "list";
type SortBy = "name" | "updatedAt";

export function ProjectListScreen() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<SortBy>("name");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const navigate = useNavigate();

  async function refresh() {
    try {
      setProjects(await listProjects());
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  const types = useMemo(() => {
    const set = new Set((projects ?? []).map((p) => p.projectType).filter(Boolean) as string[]);
    return Array.from(set).sort();
  }, [projects]);

  const visible = useMemo(() => {
    let list = projects ?? [];
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.tags.some((t) => t.toLowerCase().includes(q)) ||
          (p.framework ?? "").toLowerCase().includes(q),
      );
    }
    if (typeFilter !== "all") list = list.filter((p) => p.projectType === typeFilter);
    if (favoritesOnly) list = list.filter((p) => p.isFavorite);

    return [...list].sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [projects, search, typeFilter, favoritesOnly, sortBy]);

  async function toggleFavorite(project: Project) {
    const updated = await updateProject(project.id, { isFavorite: !project.isFavorite });
    setProjects((prev) => prev?.map((p) => (p.id === updated.id ? updated : p)) ?? prev);
  }

  if (error) {
    return <div className="text-status-danger">Failed to load projects: {error}</div>;
  }

  if (!projects) {
    return <div className="text-text-muted">Loading projects…</div>;
  }

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Search projects…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-64"
          aria-label="Search projects"
        />
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="Filter by type"
          className="h-8 rounded-md border border-canvas-border bg-canvas-subtle px-2 text-sm text-text"
        >
          <option value="all">All types</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortBy)}
          aria-label="Sort by"
          className="h-8 rounded-md border border-canvas-border bg-canvas-subtle px-2 text-sm text-text"
        >
          <option value="name">Sort: Name</option>
          <option value="updatedAt">Sort: Recently updated</option>
        </select>
        <Button
          variant={favoritesOnly ? "primary" : "secondary"}
          size="sm"
          onClick={() => setFavoritesOnly((v) => !v)}
        >
          ★ Favorites
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
            Import
          </Button>
          <Button size="sm" onClick={() => setNewOpen(true)}>
            New Project
          </Button>
          <Button
            variant={viewMode === "grid" ? "primary" : "secondary"}
            size="sm"
            onClick={() => setViewMode("grid")}
          >
            Grid
          </Button>
          <Button
            variant={viewMode === "list" ? "primary" : "secondary"}
            size="sm"
            onClick={() => setViewMode("list")}
          >
            List
          </Button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-text-muted">
          <p>No projects match your filters.</p>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
              Import a project
            </Button>
            <Button size="sm" onClick={() => setNewOpen(true)}>
              New Project
            </Button>
          </div>
        </div>
      ) : (
        <div
          className={
            viewMode === "grid"
              ? "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
              : "flex flex-col gap-2"
          }
        >
          {visible.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              onToggleFavorite={() => toggleFavorite(project)}
            />
          ))}
        </div>
      )}

      <ImportProjectDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={() => refresh()}
      />
      <NewProjectDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreated={(project) => navigate(`/projects/${project.id}`)}
      />
    </div>
  );
}

function NewProjectDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (project: Project) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const project = await createProject({ name });
      setName("");
      onOpenChange(false);
      onCreated(project);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>New project</DialogTitle>
        <DialogDescription>
          Give it a name now — you can fill in every other field afterward on its detail page.
        </DialogDescription>
        <div className="mt-4 flex flex-col gap-3">
          <Input
            autoFocus
            placeholder="my-project"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Project name"
          />
          {error && <p className="text-sm text-status-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button size="sm" disabled={!name.trim() || busy} onClick={create}>
              {busy ? "Creating…" : "Create"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ProjectCard({
  project,
  onToggleFavorite,
}: {
  project: Project;
  onToggleFavorite: () => void;
}) {
  return (
    <Link
      to={`/projects/${project.id}`}
      className="flex flex-col gap-2 rounded-lg border border-canvas-border bg-canvas-raised p-3 shadow-panel transition-colors hover:border-accent"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-medium text-text">{project.name}</p>
          <p className="text-xs text-text-muted">
            {project.language ?? "Unknown"}
            {project.framework ? ` · ${project.framework}` : ""}
          </p>
        </div>
        <button
          type="button"
          aria-label={project.isFavorite ? "Unfavorite" : "Favorite"}
          onClick={(e) => {
            e.preventDefault();
            onToggleFavorite();
          }}
          className={project.isFavorite ? "text-status-warning" : "text-text-faint hover:text-text-muted"}
        >
          ★
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {project.defaultBranch && <Badge tone="info">{project.defaultBranch}</Badge>}
        {project.workingDirectoryMissing && <Badge tone="danger">Directory missing</Badge>}
        {project.tags.map((tag) => (
          <Badge key={tag}>{tag}</Badge>
        ))}
      </div>

      <div className="mt-1 flex items-center gap-2" onClick={(e) => e.preventDefault()}>
        <Button variant="secondary" size="sm" disabled title="Available once the Execution Engine ships (Phase 3)">
          Build
        </Button>
        <Button variant="secondary" size="sm" disabled title="Available once the Execution Engine ships (Phase 3)">
          Run
        </Button>
        <Button variant="secondary" size="sm" disabled title="Available once the Execution Engine ships (Phase 3)">
          Stop
        </Button>
      </div>
    </Link>
  );
}
