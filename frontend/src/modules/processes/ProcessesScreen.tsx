import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { clsx } from "clsx";
import {
  flattenProcesses,
  processKey,
  stopProcess,
  type ManagedProcess,
} from "../../api/processes";
import { restartExecution } from "../../api/executions";
import { ApiError } from "../../api/http";
import { portConflictOf, type PortConflictReport } from "../../api/ports";
import { PortConflictDialog } from "../ports/PortConflictDialog";
import { useMonitor, useMonitorSubscription } from "../../state/monitor";
import { Badge } from "../../design-system/badge";
import { Button } from "../../design-system/button";
import { ConfirmDialog } from "../../design-system/confirm-dialog";
import { Table, TableCell, TableHead, TableRow } from "../../design-system/table";
import { formatBytes, formatClock, formatCpu, formatUptime } from "./format";

type Intent = { kind: "stop" | "kill" | "restart"; process: ManagedProcess };

const ROLE_LABEL: Record<ManagedProcess["role"], string> = {
  "execution-root": "Action",
  "terminal-shell": "Terminal",
  descendant: "Child",
};

/** Everything the portal started, and everything those processes started (spec.md US1/US2). */
export function ProcessesScreen() {
  useMonitorSubscription("processes");
  const processes = useMonitor((s) => s.processes);
  const error = useMonitor((s) => s.errors.processes);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [intent, setIntent] = useState<Intent | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [portConflict, setPortConflict] = useState<{ report: PortConflictReport; startAnyway: () => void } | null>(null);
  const [, setTick] = useState(0);

  // Uptimes tick between snapshots.
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const running = useMemo(() => (processes ?? []).filter((p) => p.status === "running"), [processes]);
  const orphaned = useMemo(() => (processes ?? []).filter((p) => p.status === "orphaned"), [processes]);

  function toggle(process: ManagedProcess) {
    setCollapsed((current) => {
      const next = new Set(current);
      const key = processKey(process);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function carryOut({ kind, process }: Intent, ignorePortConflicts = false) {
    setNotice(null);
    try {
      if (kind === "restart" && process.owner.kind === "execution") {
        await restartExecution(process.owner.executionId, { ignorePortConflicts });
        setNotice({ tone: "success", text: `Restarted "${process.owner.actionName}".` });
      } else {
        const { terminated } = await stopProcess(process, kind === "kill");
        setNotice({
          tone: "success",
          text: `${kind === "kill" ? "Killed" : "Stopped"} ${process.name} (PID ${process.pid})${terminated > 1 ? ` and ${terminated - 1} more` : ""}.`,
        });
      }
    } catch (err) {
      const report = portConflictOf(err);
      if (report) {
        // The old run is stopped by now; only the new one is waiting on the port.
        setPortConflict({ report, startAnyway: () => carryOut({ kind, process }, true) });
        return;
      }
      const message = err instanceof ApiError && err.body.code === "process-gone" ? "That process had already exited." : (err as Error).message;
      setNotice({ tone: "danger", text: message });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <header className="flex items-baseline justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-text">Processes</h1>
          <p className="text-sm text-text-muted">
            Everything the portal started — actions and terminals — and what those processes started in turn.
          </p>
        </div>
      </header>

      {notice && (
        <p className={clsx("text-sm", notice.tone === "danger" ? "text-status-danger" : "text-status-success")}>{notice.text}</p>
      )}
      {error && <p className="rounded-md border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-sm text-text">{error}</p>}

      {processes === null && !error && (
        <p className="text-sm text-text-muted">Reading processes… the first look can take a few seconds.</p>
      )}
      {processes?.length === 0 && (
        <p className="rounded-md border border-dashed border-canvas-border p-4 text-sm text-text-muted">
          Nothing is running. Processes started by <Link to="/projects" className="text-accent hover:underline">actions</Link> and{" "}
          <Link to="/terminals" className="text-accent hover:underline">terminals</Link> appear here.
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        {running.length > 0 && (
          <ProcessTable
            title={`Running (${running.length})`}
            roots={running}
            collapsed={collapsed}
            onToggle={toggle}
            onIntent={setIntent}
          />
        )}
        {orphaned.length > 0 && (
          <ProcessTable
            title={`Orphaned (${orphaned.length})`}
            description="Left running after their action ended, or after the portal restarted. The portal still knows they are its own, so they can be stopped here."
            roots={orphaned}
            collapsed={collapsed}
            onToggle={toggle}
            onIntent={setIntent}
          />
        )}
      </div>

      <ConfirmDialog
        open={intent !== null}
        title={intent ? confirmTitle(intent) : ""}
        description={intent ? confirmDescription(intent) : ""}
        confirmLabel={intent ? { stop: "Stop", kill: "Kill", restart: "Restart" }[intent.kind] : ""}
        danger={intent?.kind !== "restart"}
        onConfirm={() => intent && carryOut(intent)}
        onOpenChange={(open) => !open && setIntent(null)}
      />
      <PortConflictDialog
        report={portConflict?.report ?? null}
        onStartAnyway={() => portConflict?.startAnyway()}
        onClose={() => setPortConflict(null)}
      />
    </div>
  );
}

function ProcessTable({
  title,
  description,
  roots,
  collapsed,
  onToggle,
  onIntent,
}: {
  title: string;
  description?: string;
  roots: ManagedProcess[];
  collapsed: Set<string>;
  onToggle: (process: ManagedProcess) => void;
  onIntent: (intent: Intent) => void;
}) {
  const rows: Array<{ process: ManagedProcess; depth: number }> = [];
  const walk = (process: ManagedProcess, depth: number) => {
    rows.push({ process, depth });
    if (!collapsed.has(processKey(process))) process.children.forEach((child) => walk(child, depth + 1));
  };
  roots.forEach((root) => walk(root, 0));

  return (
    <section className="mb-6">
      <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-text-faint">{title}</h2>
      {description && <p className="mb-2 text-xs text-text-muted">{description}</p>}
      <Table aria-label={title}>
        <thead>
          <tr>
            <TableHead>Process</TableHead>
            <TableHead>Belongs to</TableHead>
            <TableHead className="text-right">CPU</TableHead>
            <TableHead className="text-right">Memory</TableHead>
            <TableHead>Started</TableHead>
            <TableHead>Uptime</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ process, depth }) => (
            <ProcessRow
              key={processKey(process)}
              process={process}
              depth={depth}
              expanded={!collapsed.has(processKey(process))}
              onToggle={() => onToggle(process)}
              onIntent={onIntent}
            />
          ))}
        </tbody>
      </Table>
    </section>
  );
}

function ProcessRow({
  process,
  depth,
  expanded,
  onToggle,
  onIntent,
}: {
  process: ManagedProcess;
  depth: number;
  expanded: boolean;
  onToggle: () => void;
  onIntent: (intent: Intent) => void;
}) {
  const canRestart = process.role === "execution-root" && process.status === "running";
  return (
    <TableRow>
      <TableCell className="max-w-[420px]">
        <div className="flex items-start gap-1.5" style={{ paddingLeft: depth * 16 }}>
          {process.children.length > 0 ? (
            <button
              type="button"
              onClick={onToggle}
              aria-label={expanded ? `Collapse ${process.name}` : `Expand ${process.name}`}
              aria-expanded={expanded}
              className="w-4 shrink-0 text-text-faint hover:text-text"
            >
              {expanded ? "▾" : "▸"}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-medium text-text">{process.name}</span>
              <span className="font-mono text-xs text-text-faint">PID {process.pid}</span>
              <span className="font-mono text-xs text-text-faint">← {process.ppid}</span>
              {depth === 0 && <Badge>{ROLE_LABEL[process.role]}</Badge>}
            </div>
            <div className="truncate font-mono text-xs text-text-muted" title={process.commandLine ?? undefined}>
              {process.commandLine ?? "command line not visible"}
            </div>
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {/* Children belong to the same owner as their root; repeating it on every row is noise. */}
        {depth === 0 && <OwnerLink process={process} />}
      </TableCell>
      <TableCell className="text-right font-mono text-xs">{formatCpu(process.cpuPercent)}</TableCell>
      <TableCell className="whitespace-nowrap text-right font-mono text-xs">{formatBytes(process.memoryBytes)}</TableCell>
      <TableCell className="whitespace-nowrap text-xs">{formatClock(process.startedAt)}</TableCell>
      <TableCell className="whitespace-nowrap text-xs">{formatUptime(process.startedAt)}</TableCell>
      <TableCell>
        {process.status === "orphaned" ? (
          <Badge tone="warning" title="Its action or parent has ended, but it is still running">
            Orphaned
          </Badge>
        ) : (
          <Badge tone="info">Running</Badge>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap text-right">
        <div className="flex justify-end gap-1">
          {canRestart && (
            <Button size="sm" variant="ghost" onClick={() => onIntent({ kind: "restart", process })}>
              Restart
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => onIntent({ kind: "stop", process })}>
            Stop
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onIntent({ kind: "kill", process })}>
            Kill
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function OwnerLink({ process }: { process: ManagedProcess }) {
  const { owner } = process;
  if (owner.kind === "terminal") {
    return (
      <Link to="/terminals" className="text-accent hover:underline">
        Terminal · {owner.profileName}
      </Link>
    );
  }
  return (
    <Link to={`/projects/${owner.projectId}`} className="text-accent hover:underline">
      {owner.projectName} › {owner.actionName}
    </Link>
  );
}

function confirmTitle({ kind, process }: Intent): string {
  if (kind === "restart" && process.owner.kind === "execution") return `Restart "${process.owner.actionName}"?`;
  return `${kind === "kill" ? "Kill" : "Stop"} ${process.name} (PID ${process.pid})?`;
}

function confirmDescription({ kind, process }: Intent): string {
  const others = flattenProcesses([process]).length - 1;
  const alsoOthers = others > 0 ? ` with the ${others} process${others === 1 ? "" : "es"} it started` : "";
  if (kind === "restart") return "The current run is stopped and the action runs again as a new execution.";
  const how =
    kind === "kill"
      ? `It is terminated immediately${alsoOthers}.`
      : `It is asked to exit${alsoOthers}, and forced if it has not exited after a few seconds.`;
  if (process.role === "execution-root" && process.status === "running" && process.owner.kind === "execution") {
    return `${how} The execution of "${process.owner.actionName}" ends as Cancelled.`;
  }
  if (process.role === "terminal-shell") return `${how} The terminal tab shows the shell as exited.`;
  return how;
}
