import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { listProjects, type Project } from "../../api/projects";
import { cancelGitOperation, cloneRepository, getRepository, type RepositoryStatus } from "../../api/git";
import { useGitOperations, visibleOutput } from "../../state/gitOperations";
import { Badge } from "../../design-system/badge";
import { Button } from "../../design-system/button";
import { Input } from "../../design-system/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../design-system/dialog";
import { ImportProjectDialog } from "../projects/ImportProjectDialog";

type Summary = { state: "loading" } | { state: "ok"; status: RepositoryStatus } | { state: "none"; message: string };

const CONCURRENT_READS = 4;

/** Every project's repository at a glance, and cloning new ones (spec.md US4, US5). */
export function RepositoriesScreen() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summaries, setSummaries] = useState<Record<number, Summary>>({});
  const [cloneOpen, setCloneOpen] = useState(false);
  const [importPath, setImportPath] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await listProjects();
      setProjects(list);
      setSummaries(Object.fromEntries(list.map((p) => [p.id, { state: "loading" } as Summary])));
      // A few at a time: each read runs Git.
      const queue = [...list];
      await Promise.all(
        Array.from({ length: CONCURRENT_READS }, async () => {
          for (let project = queue.shift(); project; project = queue.shift()) {
            const id = project.id;
            const summary: Summary = await getRepository(id).then(
              (r) => (r.available ? { state: "ok", status: r.status } : { state: "none", message: r.message }),
              (e: Error) => ({ state: "none", message: e.message }),
            );
            setSummaries((current) => ({ ...current, [id]: summary }));
          }
        }),
      );
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <header className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-text">Repositories</h1>
          <p className="text-sm text-text-muted">The Git repository behind each project — status, history, branches and sync.</p>
        </div>
        <Button size="sm" onClick={() => setCloneOpen(true)}>
          Clone…
        </Button>
      </header>

      {error && <p className="text-sm text-status-danger">Could not load projects: {error}</p>}
      {!projects && !error && <p className="text-sm text-text-muted">Loading projects…</p>}
      {projects?.length === 0 && (
        <p className="rounded-md border border-dashed border-canvas-border p-4 text-sm text-text-muted">
          No projects yet. Clone a repository, or <Link to="/projects" className="text-accent hover:underline">import a project</Link>.
        </p>
      )}

      {projects && projects.length > 0 && (
        <ul className="flex flex-col divide-y divide-canvas-border overflow-y-auto rounded-md border border-canvas-border">
          {projects.map((project) => (
            <li key={project.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <Link to={`/repositories/${project.id}`} className="font-medium text-accent hover:underline">
                  {project.name}
                </Link>
                <div className="truncate font-mono text-xs text-text-faint">{project.repositoryPath || project.workingDirectory || "no folder"}</div>
              </div>
              <RepositorySummary summary={summaries[project.id] ?? { state: "loading" }} />
            </li>
          ))}
        </ul>
      )}

      <CloneDialog
        open={cloneOpen}
        onOpenChange={setCloneOpen}
        onCloned={(path) => {
          setCloneOpen(false);
          setImportPath(path);
        }}
      />
      <ImportProjectDialog
        open={importPath !== null}
        initialPath={importPath ?? undefined}
        onOpenChange={(open) => !open && setImportPath(null)}
        onImported={() => void load()}
      />
    </div>
  );
}

function RepositorySummary({ summary }: { summary: Summary }) {
  if (summary.state === "loading") return <span className="text-xs text-text-faint">reading…</span>;
  if (summary.state === "none") return <span className="text-xs text-text-faint">{summary.message}</span>;
  const { status } = summary;
  const changed = status.files.length;
  return (
    <div className="flex shrink-0 items-center gap-2">
      {status.operation && <Badge tone="warning">{status.operation} in progress</Badge>}
      <Badge tone="info" className="font-mono">
        {status.branch ?? (status.head ? `detached ${status.head.slice(0, 7)}` : "no commits")}
      </Badge>
      {status.ahead > 0 && <span className="text-xs text-text-muted" title="Commits to push">↑{status.ahead}</span>}
      {status.behind > 0 && <span className="text-xs text-text-muted" title="Commits to pull">↓{status.behind}</span>}
      <span className="w-24 text-right text-xs text-text-muted">{changed === 0 ? "clean" : `${changed} changed`}</span>
    </div>
  );
}

function CloneDialog({ open, onOpenChange, onCloned }: { open: boolean; onOpenChange: (open: boolean) => void; onCloned: (path: string) => void }) {
  const [url, setUrl] = useState("");
  const [parent, setParent] = useState("");
  const [folder, setFolder] = useState("");
  const [operationId, setOperationId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const operation = useGitOperations((s) => (operationId ? s.operations[operationId] : undefined));

  useEffect(() => {
    if (open) {
      setOperationId(null);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (operation?.state === "finished" && operation.outcome === "succeeded" && operation.clonedPath) onCloned(operation.clonedPath);
  }, [operation, onCloned]);

  function guessFolder(value: string) {
    setUrl(value);
    const name = value.trim().replace(/\/+$/, "").split(/[/:]/).pop()?.replace(/\.git$/, "") ?? "";
    if (name) setFolder(name);
  }

  async function clone() {
    setError(null);
    try {
      setOperationId(await cloneRepository({ url: url.trim(), parentDirectory: parent.trim(), folderName: folder.trim() }));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const running = operation?.state === "running";
  return (
    <Dialog open={open} onOpenChange={(next) => !running && onOpenChange(next)}>
      <DialogContent size="lg">
        <DialogTitle>Clone a repository</DialogTitle>
        <DialogDescription>
          Git uses your own credential setup for private repositories; the portal never asks for or stores passwords. Afterwards the
          folder is offered for import as a project.
        </DialogDescription>
        <div className="mt-4 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-sm text-text-muted">
          <label htmlFor="clone-url">Repository URL</label>
          <Input id="clone-url" value={url} onChange={(e) => guessFolder(e.target.value)} placeholder="https://github.com/org/repo.git" className="font-mono" />
          <label htmlFor="clone-parent">Into folder</label>
          <Input id="clone-parent" value={parent} onChange={(e) => setParent(e.target.value)} placeholder="C:\\Users\\me\\code" className="font-mono" />
          <label htmlFor="clone-name">As</label>
          <Input id="clone-name" value={folder} onChange={(e) => setFolder(e.target.value)} className="font-mono" />
        </div>
        {error && <p className="mt-3 text-sm text-status-danger">{error}</p>}
        {operation && (
          <pre className="mt-3 max-h-48 overflow-auto rounded-md border border-canvas-border p-2 font-mono text-xs text-text-muted">
            {visibleOutput(operation.output) || "Starting…"}
          </pre>
        )}
        {operation?.state === "finished" && operation.outcome !== "succeeded" && (
          <p className="mt-2 text-sm text-status-danger">
            Clone {operation.outcome === "cancelled" ? "cancelled" : "failed"}. A partly cloned folder may remain at the target path.
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          {running ? (
            <Button size="sm" variant="secondary" onClick={() => operationId && void cancelGitOperation(operationId)}>
              Cancel clone
            </Button>
          ) : (
            <>
              <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Button size="sm" disabled={!url.trim() || !parent.trim() || !folder.trim()} onClick={() => void clone()}>
                Clone
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
