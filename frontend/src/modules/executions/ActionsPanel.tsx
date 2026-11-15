import { useEffect, useState } from "react";
import {
  ACTION_CATEGORIES,
  createAction,
  deleteAction,
  listActions,
  triggerAction,
  updateAction,
  type Action,
  type ActionInput,
} from "../../api/actions";
import { cancelExecution, isActive, rerunExecution, type Execution } from "../../api/executions";
import { ApiError } from "../../api/http";
import { portConflictOf, type PortConflictReport } from "../../api/ports";
import { PortConflictDialog } from "../ports/PortConflictDialog";
import { useExecutions } from "../../state/executions";
import { Button } from "../../design-system/button";
import { ConfirmDialog } from "../../design-system/confirm-dialog";
import { ActionForm } from "./ActionForm";
import { ActionHistory } from "./ActionHistory";
import { ExecutionStateBadge } from "./ExecutionStateBadge";
import { OutputViewer } from "./OutputViewer";

const CATEGORY_LABEL = Object.fromEntries(ACTION_CATEGORIES.map((c) => [c.id, c.label]));

interface Notice {
  message: string;
  executionId?: number;
}

/** The most recent run of an action, preferring live state from the realtime store. */
function latestRun(action: Action, live: Record<number, Execution>): Execution | null {
  const newestLive = Object.values(live)
    .filter((e) => e.actionId === action.id)
    .sort((a, b) => b.id - a.id)[0];
  const stored = action.latestExecution ? (live[action.latestExecution.id] ?? action.latestExecution) : null;
  if (!newestLive) return stored;
  return !stored || newestLive.id >= stored.id ? newestLive : stored;
}

export function ActionsPanel({ projectId }: { projectId: number }) {
  const [actions, setActions] = useState<Action[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Action | null>(null);
  const [selectedActionId, setSelectedActionId] = useState<number | null>(null);
  const [selectedExecutionId, setSelectedExecutionId] = useState<number | null>(null);
  const [confirmRun, setConfirmRun] = useState<Action | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Action | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [portConflict, setPortConflict] = useState<{ report: PortConflictReport; startAnyway: () => void } | null>(null);
  const live = useExecutions((s) => s.executions);

  async function refresh() {
    try {
      setActions(await listActions(projectId));
      setLoadError(null);
    } catch (error) {
      setLoadError((error as Error).message);
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  function select(action: Action) {
    setSelectedActionId(action.id);
    setSelectedExecutionId(latestRun(action, live)?.id ?? null);
  }

  /** Surfaces a 409 as "already running" with a link to the conflicting run, instead of a generic error. */
  function showStartError(error: unknown) {
    if (error instanceof ApiError && error.status === 409) {
      const executionId = error.body.conflictingExecutionId;
      setNotice({ message: error.message, executionId: typeof executionId === "number" ? executionId : undefined });
    } else {
      setNotice({ message: (error as Error).message });
    }
  }

  async function run(action: Action, ignorePortConflicts = false) {
    setNotice(null);
    try {
      const { executionId } = await triggerAction(action.id, { ignorePortConflicts });
      setSelectedActionId(action.id);
      setSelectedExecutionId(executionId);
    } catch (error) {
      const report = portConflictOf(error);
      if (report) setPortConflict({ report, startAnyway: () => run(action, true) });
      else showStartError(error);
    }
  }

  async function rerun(executionId: number, ignorePortConflicts = false) {
    setNotice(null);
    try {
      const result = await rerunExecution(executionId, { ignorePortConflicts });
      setSelectedExecutionId(result.executionId);
    } catch (error) {
      const report = portConflictOf(error);
      if (report) setPortConflict({ report, startAnyway: () => rerun(executionId, true) });
      else showStartError(error);
    }
  }

  async function cancel(executionId: number) {
    try {
      await cancelExecution(executionId);
    } catch (error) {
      setNotice({ message: (error as Error).message });
    }
  }

  async function save(input: ActionInput) {
    if (editing) await updateAction(editing.id, input);
    else await createAction(projectId, input);
    await refresh();
  }

  async function remove(action: Action) {
    try {
      await deleteAction(action.id);
      if (selectedActionId === action.id) {
        setSelectedActionId(null);
        setSelectedExecutionId(null);
      }
      await refresh();
    } catch (error) {
      showStartError(error);
    }
  }

  const selectedAction = actions?.find((a) => a.id === selectedActionId) ?? null;
  const selectedExecution = selectedExecutionId !== null ? live[selectedExecutionId] : undefined;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="actions-heading">
      <div className="flex items-center justify-between">
        <h2 id="actions-heading" className="text-base font-semibold text-text">
          Actions
        </h2>
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          + New action
        </Button>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-md border border-status-warning/40 bg-status-warning/10 px-3 py-2 text-sm text-text">
          <span>{notice.message}</span>
          {notice.executionId !== undefined && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const conflicting = live[notice.executionId!];
                if (conflicting) setSelectedActionId(conflicting.actionId);
                setSelectedExecutionId(notice.executionId!);
                setNotice(null);
              }}
            >
              View run #{notice.executionId}
            </Button>
          )}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setNotice(null)} aria-label="Dismiss">
            ×
          </Button>
        </div>
      )}

      {loadError && <p className="text-sm text-status-danger">Could not load actions: {loadError}</p>}
      {!actions && !loadError && <p className="text-sm text-text-muted">Loading actions…</p>}
      {actions?.length === 0 && (
        <p className="rounded-md border border-dashed border-canvas-border p-4 text-sm text-text-muted">
          No actions yet. Define how to build, run, or test this project.
        </p>
      )}

      {actions && actions.length > 0 && (
        <ul className="flex flex-col divide-y divide-canvas-border rounded-md border border-canvas-border">
          {actions.map((action) => {
            const latest = latestRun(action, live);
            const running = latest !== null && isActive(latest.state);
            return (
              <li
                key={action.id}
                className={`flex items-center gap-3 px-3 py-2 ${action.id === selectedActionId ? "bg-canvas-raised" : ""}`}
              >
                <button type="button" onClick={() => select(action)} className="flex min-w-0 flex-1 flex-col text-left">
                  <span className="truncate text-sm font-medium text-text">{action.name}</span>
                  <span className="truncate font-mono text-xs text-text-muted">
                    {CATEGORY_LABEL[action.category]} · {action.command} {action.arguments.join(" ")}
                  </span>
                </button>
                {latest && <ExecutionStateBadge state={latest.state} />}
                {running ? (
                  <Button size="sm" variant="secondary" onClick={() => cancel(latest.id)}>
                    Cancel
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    onClick={() => (action.requiresConfirmation ? setConfirmRun(action) : run(action))}
                  >
                    Run
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setEditing(action);
                    setFormOpen(true);
                  }}
                >
                  Edit
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(action)} aria-label={`Delete ${action.name}`}>
                  Delete
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {selectedAction && (
        <div className="grid min-h-[320px] grid-cols-[minmax(200px,260px)_1fr] gap-3">
          <div className="min-h-0 overflow-y-auto rounded-md border border-canvas-border p-2">
            <p className="mb-2 px-1 text-xs font-medium uppercase tracking-wide text-text-faint">
              {selectedAction.name} — history
            </p>
            <ActionHistory
              actionId={selectedAction.id}
              selectedExecutionId={selectedExecutionId}
              onSelect={setSelectedExecutionId}
            />
          </div>
          {selectedExecutionId !== null ? (
            <OutputViewer
              executionId={selectedExecutionId}
              actions={
                selectedExecution && isActive(selectedExecution.state) ? (
                  <Button size="sm" variant="secondary" onClick={() => cancel(selectedExecutionId)}>
                    Cancel
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    // A re-run runs the action's current configuration, so it needs the same confirmation.
                    onClick={() =>
                      selectedAction.requiresConfirmation ? setConfirmRun(selectedAction) : rerun(selectedExecutionId)
                    }
                  >
                    Re-run
                  </Button>
                )
              }
            />
          ) : (
            <p className="self-center text-center text-sm text-text-muted">Run this action to see its output here.</p>
          )}
        </div>
      )}

      <ActionForm
        open={formOpen}
        projectId={projectId}
        action={editing}
        siblings={actions ?? []}
        onOpenChange={setFormOpen}
        onSubmit={save}
      />
      <ConfirmDialog
        open={confirmRun !== null}
        title={`Run "${confirmRun?.name}"?`}
        description={
          <>
            This action asks for confirmation before it runs:{" "}
            <code className="font-mono text-text">
              {confirmRun?.command} {confirmRun?.arguments.join(" ")}
            </code>
          </>
        }
        confirmLabel="Run"
        onConfirm={() => confirmRun && run(confirmRun)}
        onOpenChange={(open) => !open && setConfirmRun(null)}
      />
      <ConfirmDialog
        open={confirmDelete !== null}
        title={`Delete "${confirmDelete?.name}"?`}
        description="Its execution history is deleted too. This cannot be undone."
        confirmLabel="Delete"
        danger
        onConfirm={() => confirmDelete && remove(confirmDelete)}
        onOpenChange={(open) => !open && setConfirmDelete(null)}
      />
      <PortConflictDialog
        report={portConflict?.report ?? null}
        onStartAnyway={() => portConflict?.startAnyway()}
        onClose={() => setPortConflict(null)}
      />
    </section>
  );
}
