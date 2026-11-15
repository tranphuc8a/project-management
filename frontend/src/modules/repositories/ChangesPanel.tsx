import { useEffect, useMemo, useState } from "react";
import { clsx } from "clsx";
import { getDiff, gitAction, type FileDiff, type StatusFile } from "../../api/git";
import { Button } from "../../design-system/button";
import { useRepository } from "./repository-context";
import { DiffViewer } from "./DiffViewer";

const LETTER_LABEL: Record<string, string> = {
  M: "Modified",
  A: "Added",
  D: "Deleted",
  R: "Renamed",
  C: "Copied",
  T: "Type changed",
  U: "Conflicted",
  "?": "Untracked",
};

type Group = "conflicted" | "staged" | "unstaged" | "untracked";

/** Working-tree status, staging, discarding, committing (spec.md US4/US5). */
export function ChangesPanel() {
  const { projectId, status, version, act, busy } = useRepository();
  const [selected, setSelected] = useState<{ path: string; scope: "worktree" | "staged" } | null>(null);
  const [diff, setDiff] = useState<{ diff: FileDiff | null; loading: boolean; error: string | null }>({
    diff: null,
    loading: false,
    error: null,
  });
  const [message, setMessage] = useState("");

  const groups = useMemo(() => {
    const files = status.files;
    return {
      conflicted: files.filter((f) => f.conflicted),
      staged: files.filter((f) => !f.conflicted && f.index !== "." && f.index !== "?"),
      unstaged: files.filter((f) => !f.conflicted && f.worktree !== "." && f.worktree !== "?"),
      untracked: files.filter((f) => f.index === "?"),
    };
  }, [status]);

  useEffect(() => {
    if (!selected) return;
    let current = true;
    setDiff({ diff: null, loading: true, error: null });
    getDiff(projectId, selected.scope, selected.path).then(
      (result) => current && setDiff({ diff: result, loading: false, error: null }),
      (error: Error) => current && setDiff({ diff: null, loading: false, error: error.message }),
    );
    return () => {
      current = false;
    };
  }, [projectId, selected, version]);

  const post = (path: string, body: Record<string, unknown>) => (confirm: boolean) =>
    gitAction(projectId, "POST", path, { ...body, confirm });

  const stage = (paths: string[]) => act(paths.length > 1 ? "Stage all" : `Stage ${paths[0]}`, post("/stage", { paths }));
  const unstage = (paths: string[]) => act(paths.length > 1 ? "Unstage all" : `Unstage ${paths[0]}`, post("/unstage", { paths }));
  const discard = (paths: string[]) =>
    act(`Discard changes to ${paths.length > 1 ? `${paths.length} files` : paths[0]}`, post("/discard", { paths }));
  const markResolved = (paths: string[]) =>
    act(`Mark ${paths[0]} resolved`, post("/mark-resolved", { paths }), {
      explanation:
        "These files still contain conflict markers (<<<<<<<, =======, >>>>>>>). Marking them resolved stages them as they are:",
      confirmLabel: "Mark resolved anyway",
    });

  async function commit() {
    await act("Commit", () => gitAction(projectId, "POST", "/commit", { message }));
    setMessage("");
  }

  const nothingChanged = status.files.length === 0;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(280px,380px)_1fr] gap-3">
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        {nothingChanged && <p className="rounded-md border border-dashed border-canvas-border p-4 text-sm text-text-muted">No changes — the working tree matches the last commit.</p>}
        <FileGroup
          title="Conflicted"
          files={groups.conflicted}
          tone="danger"
          selected={selected}
          scope="worktree"
          onSelect={setSelected}
          actions={(f) => [{ label: "Mark resolved", run: () => markResolved([f.path]) }]}
        />
        <FileGroup
          title="Staged"
          files={groups.staged}
          letter={(f) => f.index}
          selected={selected}
          scope="staged"
          onSelect={setSelected}
          groupAction={{ label: "Unstage all", run: () => unstage(groups.staged.map((f) => f.path)) }}
          actions={(f) => [{ label: "Unstage", run: () => unstage([f.path]) }]}
        />
        <FileGroup
          title="Changes"
          files={groups.unstaged}
          letter={(f) => f.worktree}
          selected={selected}
          scope="worktree"
          onSelect={setSelected}
          groupAction={{ label: "Stage all", run: () => stage(groups.unstaged.map((f) => f.path)) }}
          actions={(f) => [
            { label: "Stage", run: () => stage([f.path]) },
            { label: "Discard…", run: () => discard([f.path]) },
          ]}
        />
        <FileGroup
          title="Untracked"
          files={groups.untracked}
          letter={() => "?"}
          selected={selected}
          scope="worktree"
          onSelect={setSelected}
          groupAction={{ label: "Stage all", run: () => stage(groups.untracked.map((f) => f.path)) }}
          actions={(f) => [{ label: "Stage", run: () => stage([f.path]) }]}
        />

        <section aria-label="Commit" className="flex flex-col gap-2 rounded-md border border-canvas-border p-3">
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            placeholder="Commit message"
            aria-label="Commit message"
            className="w-full rounded-md border border-canvas-border bg-canvas-subtle p-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          <Button size="sm" disabled={busy || groups.staged.length === 0 || !message.trim()} onClick={commit}>
            Commit {groups.staged.length > 0 ? `${groups.staged.length} staged file${groups.staged.length === 1 ? "" : "s"}` : ""}
          </Button>
          {groups.staged.length === 0 && <p className="text-xs text-text-faint">Stage changes to commit them.</p>}
        </section>
      </div>
      <div className="flex min-h-0 flex-col rounded-md border border-canvas-border">
        <DiffViewer diff={diff.diff} loading={diff.loading} error={diff.error} />
      </div>
    </div>
  );
}

interface FileAction {
  label: string;
  run: () => void;
}

function FileGroup({
  title,
  files,
  tone,
  letter = () => "U",
  selected,
  scope,
  onSelect,
  groupAction,
  actions,
}: {
  title: string;
  files: StatusFile[];
  tone?: "danger";
  letter?: (file: StatusFile) => string;
  selected: { path: string; scope: "worktree" | "staged" } | null;
  scope: "worktree" | "staged";
  onSelect: (selection: { path: string; scope: "worktree" | "staged" }) => void;
  groupAction?: FileAction;
  actions: (file: StatusFile) => FileAction[];
}) {
  const { busy } = useRepository();
  if (files.length === 0) return null;
  return (
    <section aria-label={title}>
      <div className="mb-1 flex items-center justify-between">
        <h3 className={clsx("text-xs font-medium uppercase tracking-wide", tone === "danger" ? "text-status-danger" : "text-text-faint")}>
          {title} ({files.length})
        </h3>
        {groupAction && files.length > 1 && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={groupAction.run}>
            {groupAction.label}
          </Button>
        )}
      </div>
      <ul className="flex flex-col">
        {files.map((file) => {
          const isSelected = selected?.path === file.path && selected.scope === scope;
          const code = letter(file);
          return (
            <li
              key={`${scope}:${file.path}`}
              className={clsx("group flex items-center gap-2 rounded-md px-2 py-1 text-sm", isSelected ? "bg-accent-muted" : "hover:bg-canvas-raised")}
            >
              <span title={LETTER_LABEL[code] ?? code} className="w-4 shrink-0 text-center font-mono text-xs text-text-faint">
                {code}
              </span>
              <button type="button" onClick={() => onSelect({ path: file.path, scope })} className="min-w-0 flex-1 truncate text-left text-text" title={file.path}>
                {file.origPath ? `${file.origPath} → ${file.path}` : file.path}
              </button>
              {actions(file).map((action) => (
                <Button key={action.label} size="sm" variant="ghost" disabled={busy} onClick={action.run}>
                  {action.label}
                </Button>
              ))}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
