import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { clsx } from "clsx";
import { getProject, type Project } from "../../api/projects";
import { gitAction, startGitOperation } from "../../api/git";
import { Badge } from "../../design-system/badge";
import { Button } from "../../design-system/button";
import { RepositoryProvider, useRepository } from "./repository-context";
import { ChangesPanel } from "./ChangesPanel";
import { HistoryPanel } from "./HistoryPanel";
import { BranchesPanel } from "./BranchesPanel";
import { StashesPanel } from "./StashesPanel";
import { RemotesPanel } from "./RemotesPanel";

type Tab = "changes" | "history" | "branches" | "stashes" | "remotes";

/** One project's repository (spec.md US4–US6). */
export function RepositoryScreen() {
  const projectId = Number(useParams<{ projectId: string }>().projectId);
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getProject(projectId).then(setProject, (e: Error) => setError(e.message));
  }, [projectId]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <p className="text-sm text-text-muted">
        <Link to="/repositories" className="text-accent hover:underline">
          Repositories
        </Link>{" "}
        ›{" "}
        {project ? (
          <Link to={`/projects/${project.id}`} className="text-accent hover:underline">
            {project.name}
          </Link>
        ) : (
          "…"
        )}
      </p>
      {error ? (
        <p className="text-sm text-status-danger">Could not load the project: {error}</p>
      ) : (
        <RepositoryProvider projectId={projectId}>
          <Repository />
        </RepositoryProvider>
      )}
    </div>
  );
}

function Repository() {
  const { status } = useRepository();
  const [tab, setTab] = useState<Tab>("changes");
  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "changes", label: `Changes${status.files.length ? ` (${status.files.length})` : ""}` },
    { id: "history", label: "History" },
    { id: "branches", label: "Branches" },
    { id: "stashes", label: "Stashes" },
    { id: "remotes", label: "Remotes" },
  ];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <RepositoryHeader />
      <InProgressBanner onShowChanges={() => setTab("changes")} />
      <div role="tablist" aria-label="Repository views" className="flex gap-1 border-b border-canvas-border">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={clsx(
              "-mb-px border-b-2 px-3 py-1.5 text-sm",
              tab === t.id ? "border-accent text-text" : "border-transparent text-text-muted hover:text-text",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="flex min-h-0 flex-1 flex-col">
        {tab === "changes" && <ChangesPanel />}
        {tab === "history" && <HistoryPanel />}
        {tab === "branches" && <BranchesPanel />}
        {tab === "stashes" && <StashesPanel />}
        {tab === "remotes" && <RemotesPanel />}
      </div>
    </div>
  );
}

function RepositoryHeader() {
  const { projectId, status, startLong, refresh, busy } = useRepository();
  const diverged = status.ahead > 0 && status.behind > 0;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex items-center gap-2">
        {status.branch ? (
          <Badge tone="info" className="font-mono">
            {status.branch}
          </Badge>
        ) : (
          <Badge tone="warning">{status.head ? `detached at ${status.head.slice(0, 7)}` : "no commits yet"}</Badge>
        )}
        {status.upstream ? (
          <span className="text-sm text-text-muted">
            ⇄ <span className="font-mono">{status.upstream}</span>
            {status.ahead > 0 && <span title={`${status.ahead} commit(s) to push`}> ↑{status.ahead}</span>}
            {status.behind > 0 && <span title={`${status.behind} commit(s) to pull`}> ↓{status.behind}</span>}
          </span>
        ) : (
          status.branch && <span className="text-sm text-text-faint">not published</span>
        )}
        <span className="truncate font-mono text-xs text-text-faint" title={status.root}>
          {status.root}
        </span>
      </div>
      <div className="ml-auto flex flex-wrap gap-1">
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => startLong("Fetch", () => startGitOperation(projectId, "/fetch"))}>
          Fetch
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || !status.upstream}
          onClick={() => startLong("Pull", () => startGitOperation(projectId, "/pull"))}
        >
          Pull
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || !status.branch}
          onClick={() =>
            startLong(status.upstream ? "Push" : "Publish branch", () =>
              startGitOperation(projectId, "/push", { setUpstream: !status.upstream }),
            )
          }
        >
          {status.upstream ? "Push" : "Publish"}
        </Button>
        {diverged && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              startLong(
                "Force push",
                (confirmed) =>
                  startGitOperation(
                    projectId,
                    "/push",
                    confirmed ? { force: { expectedRemoteSha: confirmed.expectedRemoteSha }, confirm: true } : { force: true },
                  ),
                {
                  explanation:
                    "Force push replaces the remote branch. These remote commits would be removed from it — and if anyone pushed after your last fetch, Git refuses:",
                  confirmLabel: "Force push",
                },
              )
            }
          >
            Force push…
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void refresh()} aria-label="Refresh">
          ↻
        </Button>
      </div>
    </div>
  );
}

function InProgressBanner({ onShowChanges }: { onShowChanges: () => void }) {
  const { projectId, status, act, busy } = useRepository();
  if (!status.operation) return null;
  const conflicted = status.files.filter((f) => f.conflicted).length;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-status-warning/40 bg-status-warning/10 px-3 py-2 text-sm text-text">
      <span>
        A {status.operation} is in progress
        {conflicted > 0 ? ` — ${conflicted} conflicted file${conflicted === 1 ? "" : "s"} to resolve.` : " — ready to continue."}
      </span>
      {conflicted > 0 && (
        <Button size="sm" variant="ghost" onClick={onShowChanges}>
          Show conflicts
        </Button>
      )}
      <div className="ml-auto flex gap-1">
        <Button size="sm" disabled={busy || conflicted > 0} onClick={() => act(`Continue ${status.operation}`, () => gitAction(projectId, "POST", "/operation/continue", {}))}>
          Continue
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => act(`Abort ${status.operation}`, () => gitAction(projectId, "POST", "/operation/abort", {}))}>
          Abort
        </Button>
      </div>
    </div>
  );
}
