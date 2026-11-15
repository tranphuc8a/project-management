import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { clsx } from "clsx";
import { cancelExecution, isActive, listRecentExecutions, rerunExecution, type ExecutionSummary } from "../../api/executions";
import { ApiError } from "../../api/http";
import { portConflictOf, type PortConflictReport } from "../../api/ports";
import { useExecutions } from "../../state/executions";
import { PortConflictDialog } from "../ports/PortConflictDialog";
import { Button } from "../../design-system/button";
import { ConfirmDialog } from "../../design-system/confirm-dialog";
import { ExecutionStateBadge, formatDuration } from "./ExecutionStateBadge";
import { OutputViewer } from "./OutputViewer";

/** Every project's running, queued, and recent executions in one place. */
export function ExecutionCenterScreen() {
  const [summaries, setSummaries] = useState<ExecutionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const live = useExecutions((s) => s.executions);

  // New executions only arrive as live state events, which carry no action or
  // project name — refetch the summaries whenever an unknown one shows up.
  const knownIds = new Set(summaries?.map((s) => s.id));
  const unknownCount = Object.keys(live).filter((id) => !knownIds.has(Number(id))).length;

  useEffect(() => {
    listRecentExecutions(100)
      .then((list) => {
        setSummaries(list);
        setError(null);
      })
      .catch((err: Error) => setError(err.message));
  }, [unknownCount]);

  const rows = useMemo(
    () => (summaries ?? []).map((s) => ({ ...s, ...(live[s.id] ?? {}) })),
    [summaries, live],
  );
  const active = rows.filter((r) => isActive(r.state));
  const finished = rows.filter((r) => !isActive(r.state));

  useEffect(() => {
    if (active.length === 0) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [active.length]);

  const selected = rows.find((r) => r.id === selectedId);
  const [confirmRerun, setConfirmRerun] = useState<ExecutionSummary | null>(null);
  const [portConflict, setPortConflict] = useState<{ report: PortConflictReport; startAnyway: () => void } | null>(null);

  async function act(action: () => Promise<unknown>, startAnyway?: () => void) {
    setNotice(null);
    try {
      await action();
    } catch (err) {
      const report = portConflictOf(err);
      if (report && startAnyway) setPortConflict({ report, startAnyway });
      else setNotice(err instanceof ApiError ? err.message : (err as Error).message);
    }
  }

  function rerun(executionId: number, ignorePortConflicts = false) {
    void act(
      async () => {
        const { executionId: next } = await rerunExecution(executionId, { ignorePortConflicts });
        setSelectedId(next);
      },
      () => rerun(executionId, true),
    );
  }

  if (error) return <p className="text-status-danger">Could not load executions: {error}</p>;
  if (!summaries) return <p className="text-text-muted">Loading executions…</p>;

  return (
    <div className="flex h-full min-h-0 gap-4">
      <div className="flex w-[380px] shrink-0 flex-col gap-4 overflow-y-auto">
        <h1 className="text-lg font-semibold text-text">Executions</h1>
        {notice && <p className="text-sm text-status-warning">{notice}</p>}
        {rows.length === 0 && (
          <p className="text-sm text-text-muted">
            Nothing has run yet. Define an action on a <Link to="/projects" className="text-accent hover:underline">project</Link> to get started.
          </p>
        )}
        <ExecutionGroup title={`Running & queued (${active.length})`} rows={active} selectedId={selectedId} onSelect={setSelectedId} />
        <ExecutionGroup title="Recent" rows={finished} selectedId={selectedId} onSelect={setSelectedId} />
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {selected ? (
          <>
            <p className="mb-2 text-sm text-text-muted">
              <Link to={`/projects/${selected.projectId}`} className="text-accent hover:underline">
                {selected.projectName}
              </Link>{" "}
              › {selected.actionName}
            </p>
            <OutputViewer
              executionId={selected.id}
              actions={
                isActive(selected.state) ? (
                  <Button size="sm" variant="secondary" onClick={() => act(() => cancelExecution(selected.id))}>
                    Cancel
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => (selected.requiresConfirmation ? setConfirmRerun(selected) : rerun(selected.id))}
                  >
                    Re-run
                  </Button>
                )
              }
            />
          </>
        ) : (
          <p className="m-auto text-sm text-text-muted">Select an execution to see its output.</p>
        )}
      </div>
      <ConfirmDialog
        open={confirmRerun !== null}
        title={`Re-run "${confirmRerun?.actionName}"?`}
        description="This action asks for confirmation before it runs."
        confirmLabel="Run"
        onConfirm={() => confirmRerun && rerun(confirmRerun.id)}
        onOpenChange={(open) => !open && setConfirmRerun(null)}
      />
      <PortConflictDialog
        report={portConflict?.report ?? null}
        onStartAnyway={() => portConflict?.startAnyway()}
        onClose={() => setPortConflict(null)}
      />
    </div>
  );
}

function ExecutionGroup({
  title,
  rows,
  selectedId,
  onSelect,
}: {
  title: string;
  rows: ExecutionSummary[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <section>
      <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-text-faint">{title}</h2>
      <ul className="flex flex-col gap-1">
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => onSelect(row.id)}
              className={clsx(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                row.id === selectedId ? "bg-accent-muted" : "hover:bg-canvas-raised",
              )}
            >
              <ExecutionStateBadge state={row.state} />
              <span className="min-w-0 flex-1 truncate">
                <span className="text-text">{row.actionName}</span>
                <span className="text-text-muted"> · {row.projectName}</span>
              </span>
              <span className="shrink-0 text-xs text-text-faint">{formatDuration(row.startedAt, row.endedAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
