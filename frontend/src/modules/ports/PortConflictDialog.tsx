import type { PortConflictReport, PortHolder } from "../../api/ports";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../design-system/dialog";
import { Button } from "../../design-system/button";

function describeHolder(holder: PortHolder): string {
  const who = `${holder.name ?? "a process"} (PID ${holder.pid})`;
  if (!holder.managed || !holder.owner) return `${who}, which the portal did not start`;
  if (holder.owner.kind === "terminal") return `${who}, running in a terminal`;
  return `${who}, from ${holder.owner.projectName} › ${holder.owner.actionName}`;
}

/**
 * Shown instead of starting an action whose expected port is taken (FR-017):
 * who holds it, which ports are free instead, and the choice to start anyway.
 */
export function PortConflictDialog({
  report,
  onStartAnyway,
  onClose,
}: {
  report: PortConflictReport | null;
  onStartAnyway: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={report !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{report && report.conflicts.length > 1 ? "Ports already in use" : "Port already in use"}</DialogTitle>
        <DialogDescription>Nothing has been started yet.</DialogDescription>
        <ul className="mt-3 flex flex-col gap-3 text-sm text-text">
          {report?.conflicts.map(({ port, entry }) => (
            <li key={port}>
              <p>
                <span className="font-mono">{port}</span> is held by{" "}
                {entry.holders.length > 0 ? entry.holders.map(describeHolder).join(" and ") : "a process the OS does not name"}.
              </p>
              {(report.suggestions[port] ?? []).length > 0 && (
                <p className="mt-1 text-text-muted">
                  Free instead: <span className="font-mono">{report.suggestions[port].join(", ")}</span> — change the action's
                  expected ports and the program's own port setting to use one.
                </p>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => {
              onClose();
              onStartAnyway();
            }}
          >
            Start anyway
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
