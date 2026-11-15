import { useCallback, useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { getCommit, getCommitDiff, getLog, gitAction, type Commit, type CommitDetail, type FileDiff } from "../../api/git";
import { layoutGraph, type GraphRow, type GraphState } from "../../lib/graph-lanes";
import { Badge } from "../../design-system/badge";
import { Button } from "../../design-system/button";
import { useRepository } from "./repository-context";
import { CommitGraphCell, GRAPH_ROW_HEIGHT } from "./CommitGraph";
import { DiffViewer } from "./DiffViewer";

const PAGE = 100;

/** Commit history with the branch graph, commit details, and the history operations (spec.md US4, US6). */
export function HistoryPanel() {
  const { projectId, version } = useRepository();
  const [commits, setCommits] = useState<Commit[]>([]);
  const [rows, setRows] = useState<GraphRow[]>([]);
  const graphState = useRef<GraphState>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(
    async (skip: number) => {
      setLoading(true);
      try {
        const page = await getLog(projectId, skip, PAGE);
        const layout = layoutGraph(page.commits, skip === 0 ? [] : graphState.current);
        graphState.current = layout.state;
        setCommits((current) => (skip === 0 ? page.commits : [...current, ...page.commits]));
        setRows((current) => (skip === 0 ? layout.rows : [...current, ...layout.rows]));
        setHasMore(page.hasMore);
        setError(null);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [projectId],
  );

  // Reloaded after every operation: history may have changed.
  useEffect(() => {
    void load(0);
  }, [load, version]);

  const graphWidth = Math.max(1, ...rows.map((r) => r.width));

  if (error) return <p className="text-sm text-status-danger">Could not read the history: {error}</p>;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(360px,1fr)_minmax(360px,1fr)] gap-3">
      <div className="min-h-0 overflow-y-auto rounded-md border border-canvas-border" role="list" aria-label="Commit history">
        {commits.length === 0 && !loading && <p className="p-4 text-sm text-text-muted">No commits yet.</p>}
        {commits.map((commit, i) => (
          <button
            key={commit.sha}
            type="button"
            role="listitem"
            onClick={() => setSelected(commit.sha)}
            className={clsx(
              "flex w-full items-center gap-2 pr-3 text-left text-sm",
              selected === commit.sha ? "bg-accent-muted" : "hover:bg-canvas-raised",
            )}
            style={{ height: GRAPH_ROW_HEIGHT }}
          >
            {rows[i] && <CommitGraphCell row={rows[i]} width={graphWidth} />}
            {commit.refs.map((ref) => (
              <Badge key={ref} tone={ref.startsWith("HEAD") ? "info" : ref.startsWith("tag:") ? "warning" : "neutral"}>
                {ref.replace("HEAD -> ", "")}
              </Badge>
            ))}
            <span className="min-w-0 flex-1 truncate text-text">{commit.subject}</span>
            <span className="shrink-0 text-xs text-text-faint">{commit.authorName}</span>
            <span className="w-24 shrink-0 text-right text-xs text-text-faint">{new Date(commit.authorDate).toLocaleDateString()}</span>
          </button>
        ))}
        {loading && <p className="p-3 text-sm text-text-muted">Loading history…</p>}
        {hasMore && !loading && (
          <div className="p-2 text-center">
            <Button size="sm" variant="ghost" onClick={() => void load(commits.length)}>
              Load more
            </Button>
          </div>
        )}
      </div>
      <div className="flex min-h-0 flex-col rounded-md border border-canvas-border">
        {selected ? <CommitPanel sha={selected} /> : <p className="p-3 text-sm text-text-muted">Select a commit to see its details.</p>}
      </div>
    </div>
  );
}

function CommitPanel({ sha }: { sha: string }) {
  const { projectId, status, act, busy } = useRepository();
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<{ diff: FileDiff | null; loading: boolean; error: string | null }>({ diff: null, loading: false, error: null });
  const [resetMode, setResetMode] = useState<"soft" | "mixed" | "hard">("mixed");

  useEffect(() => {
    let current = true;
    setDetail(null);
    setFile(null);
    getCommit(projectId, sha).then(
      (d) => current && setDetail(d),
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [projectId, sha]);

  useEffect(() => {
    if (!file) return;
    let current = true;
    setDiff({ diff: null, loading: true, error: null });
    getCommitDiff(projectId, sha, file).then(
      (d) => current && setDiff({ diff: d, loading: false, error: null }),
      (e: Error) => current && setDiff({ diff: null, loading: false, error: e.message }),
    );
    return () => {
      current = false;
    };
  }, [projectId, sha, file]);

  if (error) return <p className="p-3 text-sm text-status-danger">{error}</p>;
  if (!detail) return <p className="p-3 text-sm text-text-muted">Loading commit…</p>;

  const short = detail.sha.slice(0, 7);
  const post = (path: string, body: Record<string, unknown>) => (confirm: boolean) => gitAction(projectId, "POST", path, { ...body, confirm });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-canvas-border p-3 text-sm">
        <pre className="whitespace-pre-wrap font-sans text-text">{detail.body || detail.subject}</pre>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-text-muted">
          <dt>Commit</dt>
          <dd className="font-mono">{detail.sha}</dd>
          <dt>Author</dt>
          <dd>
            {detail.authorName} &lt;{detail.authorEmail}&gt; · {new Date(detail.authorDate).toLocaleString()}
          </dd>
          {detail.committerName !== detail.authorName && (
            <>
              <dt>Committer</dt>
              <dd>{detail.committerName}</dd>
            </>
          )}
          <dt>Parents</dt>
          <dd className="font-mono">{detail.parents.map((p) => p.slice(0, 7)).join(", ") || "none (first commit)"}</dd>
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-1">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`Check out ${short}`, post("/checkout", { commit: detail.sha }))}>
            Check out
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`Cherry-pick ${short}`, post("/cherry-pick", { sha: detail.sha }))}>
            Cherry-pick
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`Revert ${short}`, post("/revert", { sha: detail.sha }))}>
            Revert
          </Button>
          <span className="ml-2 text-xs text-text-faint">Reset {status.branch ?? "HEAD"} to here:</span>
          <select
            value={resetMode}
            onChange={(e) => setResetMode(e.target.value as typeof resetMode)}
            aria-label="Reset mode"
            className="h-7 rounded-md border border-canvas-border bg-canvas-subtle px-1.5 text-xs text-text"
          >
            <option value="soft">soft — keep changes staged</option>
            <option value="mixed">mixed — keep changes unstaged</option>
            <option value="hard">hard — discard changes</option>
          </select>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => act(`Reset ${status.branch ?? "HEAD"} to ${short} (${resetMode})`, post("/reset", { mode: resetMode, target: detail.sha }))}
          >
            Reset…
          </Button>
        </div>
      </div>
      <ul className="max-h-48 shrink-0 overflow-y-auto border-b border-canvas-border py-1" aria-label="Changed files">
        {detail.files.map((f) => (
          <li key={f.path}>
            <button
              type="button"
              onClick={() => setFile(f.path)}
              className={clsx("flex w-full items-center gap-2 px-3 py-0.5 text-left text-xs", file === f.path ? "bg-accent-muted" : "hover:bg-canvas-raised")}
            >
              <span className="w-4 font-mono text-text-faint">{f.status}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-text">{f.origPath ? `${f.origPath} → ${f.path}` : f.path}</span>
              {f.binary ? (
                <span className="text-text-faint">binary</span>
              ) : (
                <span>
                  <span className="text-status-success">+{f.additions}</span> <span className="text-status-danger">−{f.deletions}</span>
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {file && <DiffViewer diff={diff.diff} loading={diff.loading} error={diff.error} />}
    </div>
  );
}
