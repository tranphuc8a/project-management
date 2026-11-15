import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import {
  cancelGitOperation,
  getRepository,
  willLoseOf,
  type OperationResult,
  type RepositoryStatus,
  type Unavailable,
  type WillLose,
} from "../../api/git";
import { useGitOperations, visibleOutput } from "../../state/gitOperations";
import { Button } from "../../design-system/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../design-system/dialog";

interface Notice {
  tone: "success" | "warning" | "danger";
  text: string;
  /** Git's own output, for a failure. */
  detail?: string;
}

interface PendingLoss {
  title: string;
  explanation: string;
  willLose: WillLose;
  confirmLabel: string;
  proceed: () => void;
}

export interface ActOptions {
  /** Says what the listed files/commits are when the confirmation is not about losing them. */
  explanation?: string;
  confirmLabel?: string;
}

interface RepositoryContextValue {
  projectId: number;
  status: RepositoryStatus;
  /** Bumped after every change, so each panel reloads what it shows. */
  version: number;
  busy: boolean;
  refresh: () => Promise<void>;
  /** A short Git operation; a 428 becomes a confirmation dialog listing what would be lost, then a retry with `confirm`. */
  act: (title: string, call: (confirm: boolean) => Promise<OperationResult>, options?: ActOptions) => Promise<void>;
  /** A long Git operation (fetch, pull, push); its log is shown while it runs. */
  startLong: (title: string, call: (confirmed: WillLose | null) => Promise<string>, options?: ActOptions) => Promise<void>;
}

const RepositoryContext = createContext<RepositoryContextValue | null>(null);

export function useRepository(): RepositoryContextValue {
  const value = useContext(RepositoryContext);
  if (!value) throw new Error("useRepository outside RepositoryProvider");
  return value;
}

/**
 * Loads a project's repository and runs Git operations against it, with the
 * one confirmation flow for destructive steps (FR-036) and one way to report
 * outcomes — succeeded, failed with Git's own message, or stopped on conflicts.
 */
export function RepositoryProvider({ projectId, children }: { projectId: number; children: ReactNode }) {
  const [state, setState] = useState<{ status: RepositoryStatus } | Unavailable | { error: string } | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pendingLoss, setPendingLoss] = useState<PendingLoss | null>(null);
  const [watching, setWatching] = useState<{ id: string; title: string } | null>(null);
  const watched = useGitOperations((s) => (watching ? s.operations[watching.id] : undefined));

  const refresh = useCallback(async () => {
    try {
      const result = await getRepository(projectId);
      setState(result.available ? { status: result.status } : result);
    } catch (error) {
      setState({ error: (error as Error).message });
    }
    setVersion((v) => v + 1);
  }, [projectId]);

  useEffect(() => {
    setState(null);
    void refresh();
  }, [refresh]);

  const report = useCallback((title: string, operation: OperationResult["operation"]) => {
    if (operation.outcome === "succeeded") setNotice({ tone: "success", text: `${title}: done.` });
    else if (operation.outcome === "conflicts") {
      setNotice({
        tone: "warning",
        text: `${title} stopped on conflicts in ${operation.conflicts.length} file(s). Resolve them, mark them resolved, then Continue — or Abort.`,
      });
    } else if (operation.outcome === "cancelled") setNotice({ tone: "warning", text: `${title}: cancelled.` });
    else setNotice({ tone: "danger", text: `${title} failed.`, detail: visibleOutput(operation.output) });
  }, []);

  // A long operation reports when its last event arrives.
  useEffect(() => {
    if (watching && watched?.state === "finished") {
      report(watching.title, watched);
      void refresh();
    }
  }, [watching, watched, report, refresh]);

  const act: RepositoryContextValue["act"] = useCallback(
    async (title, call, options = {}) => {
      setNotice(null);
      setBusy(true);
      try {
        const result = await call(false);
        report(title, result.operation);
        await refresh();
      } catch (error) {
        const willLose = willLoseOf(error);
        if (!willLose) setNotice({ tone: "danger", text: (error as Error).message });
        else {
          setPendingLoss({
            title,
            explanation: options.explanation ?? "This permanently discards:",
            confirmLabel: options.confirmLabel ?? "Discard and continue",
            willLose,
            proceed: () => void act(title, () => call(true), options),
          });
        }
      } finally {
        setBusy(false);
      }
    },
    [refresh, report],
  );

  const startLong: RepositoryContextValue["startLong"] = useCallback(async (title, call, options = {}) => {
    setNotice(null);
    try {
      setWatching({ id: await call(null), title });
    } catch (error) {
      const willLose = willLoseOf(error);
      if (!willLose) setNotice({ tone: "danger", text: (error as Error).message });
      else {
        setPendingLoss({
          title,
          explanation: options.explanation ?? "This permanently discards:",
          confirmLabel: options.confirmLabel ?? "Continue",
          willLose,
          proceed: () => void call(willLose).then((id) => setWatching({ id, title }), (e: Error) => setNotice({ tone: "danger", text: e.message })),
        });
      }
    }
  }, []);

  if (state === null) return <p className="text-sm text-text-muted">Reading the repository…</p>;
  if ("error" in state) return <p className="text-sm text-status-danger">Could not read the repository: {state.error}</p>;
  if (!("status" in state)) return <NotAvailable reason={state.reason} message={state.message} />;

  return (
    <RepositoryContext.Provider value={{ projectId, status: state.status, version, busy, refresh, act, startLong }}>
      {notice && <NoticeBar notice={notice} onDismiss={() => setNotice(null)} />}
      {watched && watching && (
        <OperationLog title={watching.title} output={watched.output} running={watched.state === "running"} onClose={() => setWatching(null)} id={watched.id} />
      )}
      {children}
      <ConfirmLossDialog pending={pendingLoss} onClose={() => setPendingLoss(null)} />
    </RepositoryContext.Provider>
  );
}

function NotAvailable({ reason, message }: { reason: Unavailable["reason"]; message: string }) {
  const hint =
    reason === "not-a-repository"
      ? "Initialize a repository in the project's folder, or clone one from the Repositories page."
      : reason === "git-missing"
        ? "Install Git (2.25 or newer) and make sure it is on PATH, then reload."
        : "Update Git to 2.25 or newer, then reload.";
  return (
    <div className="rounded-md border border-dashed border-canvas-border p-4 text-sm">
      <p className="text-text">{message}</p>
      <p className="mt-1 text-text-muted">{hint}</p>
    </div>
  );
}

function NoticeBar({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
  return (
    <div
      role="status"
      className={clsx(
        "mb-3 rounded-md border px-3 py-2 text-sm text-text",
        notice.tone === "success" && "border-status-success/40 bg-status-success/10",
        notice.tone === "warning" && "border-status-warning/40 bg-status-warning/10",
        notice.tone === "danger" && "border-status-danger/40 bg-status-danger/10",
      )}
    >
      <div className="flex items-start gap-2">
        <span className="flex-1">{notice.text}</span>
        <Button size="sm" variant="ghost" onClick={onDismiss} aria-label="Dismiss">
          ×
        </Button>
      </div>
      {notice.detail && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-xs text-text-muted">{notice.detail}</pre>}
    </div>
  );
}

function OperationLog({ id, title, output, running, onClose }: { id: string; title: string; output: string; running: boolean; onClose: () => void }) {
  return (
    <section aria-label={`${title} output`} className="mb-3 rounded-md border border-canvas-border">
      <div className="flex items-center gap-2 border-b border-canvas-border px-3 py-1.5 text-sm">
        <span className="font-medium text-text">{title}</span>
        <span className="text-xs text-text-muted">{running ? "running…" : "finished"}</span>
        <div className="ml-auto flex gap-1">
          {running ? (
            <Button size="sm" variant="secondary" onClick={() => void cancelGitOperation(id)}>
              Cancel
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={onClose}>
              Close
            </Button>
          )}
        </div>
      </div>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap p-3 font-mono text-xs text-text-muted">
        {visibleOutput(output) || (running ? "Waiting for Git…" : "No output.")}
      </pre>
    </section>
  );
}

/** The confirmation for anything that discards work: what exactly would be lost, before it happens (FR-036). */
function ConfirmLossDialog({ pending, onClose }: { pending: PendingLoss | null; onClose: () => void }) {
  const loss = pending?.willLose;
  return (
    <Dialog open={pending !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg">
        <DialogTitle>{pending?.title}?</DialogTitle>
        <DialogDescription>{pending?.explanation}</DialogDescription>
        <div className="mt-3 flex max-h-80 flex-col gap-3 overflow-auto text-sm text-text">
          {loss?.branch && (
            <p>
              Branch <span className="font-mono">{loss.branch}</span>
            </p>
          )}
          {loss?.remote && (
            <p>
              Remote <span className="font-mono">{loss.remote}</span>
            </p>
          )}
          {loss?.stash && <p>Stash: {loss.stash.message}</p>}
          {loss?.files && loss.files.length > 0 && (
            <div>
              <p className="text-text-muted">{loss.files.length} file(s):</p>
              <ul className="mt-1 list-inside list-disc font-mono text-xs">
                {loss.files.map((file) => (
                  <li key={file}>{file}</li>
                ))}
              </ul>
            </div>
          )}
          {loss?.commits && loss.commits.length > 0 && (
            <div>
              <p className="text-text-muted">{loss.commits.length} commit(s):</p>
              <ul className="mt-1 flex flex-col gap-0.5 text-xs">
                {loss.commits.map((commit) => (
                  <li key={commit.sha}>
                    <span className="font-mono text-text-faint">{commit.sha.slice(0, 7)}</span> {commit.subject}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {loss?.commits?.length === 0 && loss.expectedRemoteSha !== undefined && (
            <p className="text-text-muted">The remote has no commits that this push would replace.</p>
          )}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              onClose();
              pending?.proceed();
            }}
          >
            {pending?.confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
