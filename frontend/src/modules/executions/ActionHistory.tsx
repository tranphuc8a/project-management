import { useEffect, useMemo, useState } from "react";
import { clsx } from "clsx";
import { listActionExecutions, type Execution } from "../../api/executions";
import { useExecutions } from "../../state/executions";
import { ExecutionStateBadge, formatDuration } from "./ExecutionStateBadge";

/** Past runs of one action, newest first, kept live by the executions store. */
export function ActionHistory({
  actionId,
  selectedExecutionId,
  onSelect,
}: {
  actionId: number;
  selectedExecutionId: number | null;
  onSelect: (executionId: number) => void;
}) {
  const [fetched, setFetched] = useState<Execution[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useExecutions((s) => s.executions);

  const liveForAction = useMemo(
    () => Object.values(live).filter((e) => e.actionId === actionId),
    [live, actionId],
  );
  // Refetch when a run of this action appears that the fetched list does not know yet.
  const unknownRuns = liveForAction.filter((e) => !fetched?.some((f) => f.id === e.id)).length;

  useEffect(() => {
    setError(null);
    listActionExecutions(actionId)
      .then(setFetched)
      .catch((err: Error) => setError(err.message));
  }, [actionId, unknownRuns]);

  const rows = useMemo(() => {
    const byId = new Map<number, Execution>();
    for (const e of fetched ?? []) byId.set(e.id, live[e.id] ?? e);
    for (const e of liveForAction) byId.set(e.id, e);
    return [...byId.values()].sort((a, b) => b.id - a.id);
  }, [fetched, live, liveForAction]);

  // Re-render once a second while a run is in progress so its duration ticks.
  const [, setTick] = useState(0);
  const anyRunning = rows.some((e) => e.startedAt && !e.endedAt);
  useEffect(() => {
    if (!anyRunning) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [anyRunning]);

  if (error) return <p className="text-sm text-status-danger">Could not load history: {error}</p>;
  if (!fetched) return <p className="text-sm text-text-muted">Loading history…</p>;
  if (rows.length === 0) return <p className="text-sm text-text-muted">This action has not run yet.</p>;

  return (
    <ul className="flex flex-col gap-1" aria-label="Execution history">
      {rows.map((e) => (
        <li key={e.id}>
          <button
            type="button"
            onClick={() => onSelect(e.id)}
            className={clsx(
              "flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
              e.id === selectedExecutionId ? "bg-accent-muted" : "hover:bg-canvas-raised",
            )}
          >
            <span className="flex items-center gap-2">
              <ExecutionStateBadge state={e.state} />
              <span className="text-text">#{e.id}</span>
              {e.attemptNumber > 1 && <span className="text-text-faint">attempt {e.attemptNumber}</span>}
            </span>
            <span className="text-text-muted">
              {e.startedAt ? new Date(e.startedAt).toLocaleString() : "not started"} ·{" "}
              {formatDuration(e.startedAt, e.endedAt)}
              {e.exitCode !== null && ` · exit ${e.exitCode}`}
              {e.parentExecutionId !== null && ` · step of #${e.parentExecutionId}`}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
