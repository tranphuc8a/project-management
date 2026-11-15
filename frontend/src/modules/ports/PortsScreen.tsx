import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { clsx } from "clsx";
import {
  checkPort,
  terminatePortHolder,
  type PortCheck,
  type PortEntry,
  type PortHolder,
} from "../../api/ports";
import { ApiError } from "../../api/http";
import { useMonitor, useMonitorSubscription } from "../../state/monitor";
import { Badge } from "../../design-system/badge";
import { Button } from "../../design-system/button";
import { ConfirmDialog } from "../../design-system/confirm-dialog";
import { Input } from "../../design-system/input";
import { Table, TableCell, TableHead, TableRow } from "../../design-system/table";

interface Target {
  port: number;
  holder: PortHolder & { startedAt: number };
}

/** Every listening TCP port, who holds it, and which projects expect it (spec.md US3). */
export function PortsScreen() {
  useMonitorSubscription("ports");
  const ports = useMonitor((s) => s.ports);
  const error = useMonitor((s) => s.errors.ports);
  const [filter, setFilter] = useState("");
  const [portalOnly, setPortalOnly] = useState(false);
  const [target, setTarget] = useState<Target | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const shown = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return (ports ?? []).filter((entry) => {
      if (portalOnly && !entry.holders.some((h) => h.managed) && entry.expectedBy.length === 0) return false;
      if (!query) return true;
      return (
        String(entry.port).includes(query) ||
        entry.holders.some((h) => (h.name ?? "").toLowerCase().includes(query) || String(h.pid) === query) ||
        entry.expectedBy.some((e) => `${e.projectName} ${e.actionName}`.toLowerCase().includes(query))
      );
    });
  }, [ports, filter, portalOnly]);

  async function terminate({ port, holder }: Target) {
    setNotice(null);
    try {
      await terminatePortHolder(port, holder, !holder.managed);
      setNotice({ tone: "success", text: `${holder.managed ? "Stopped" : "Terminated"} ${holder.name ?? "the process"} (PID ${holder.pid}); port ${port} frees up once it has exited.` });
    } catch (err) {
      const code = err instanceof ApiError ? err.body.code : null;
      const text =
        code === "process-gone"
          ? "That process had already exited."
          : code === "port-holder-changed"
            ? `PID ${holder.pid} no longer holds port ${port}.`
            : (err as Error).message;
      setNotice({ tone: "danger", text });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-text">Ports</h1>
          <p className="text-sm text-text-muted">Every TCP port something is listening on, and who holds it.</p>
        </div>
        <PortChecker />
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by port, process, or project…"
          aria-label="Filter ports"
          className="h-8 w-72"
        />
        <label className="flex items-center gap-2 text-sm text-text-muted">
          <input type="checkbox" checked={portalOnly} onChange={(e) => setPortalOnly(e.target.checked)} />
          Only ports the portal is involved in
        </label>
      </div>

      {notice && (
        <p className={clsx("text-sm", notice.tone === "danger" ? "text-status-danger" : "text-status-success")}>{notice.text}</p>
      )}
      {error && <p className="rounded-md border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-sm text-text">{error}</p>}
      {ports === null && !error && <p className="text-sm text-text-muted">Reading ports… the first look can take a few seconds.</p>}
      {ports !== null && shown.length === 0 && (
        <p className="rounded-md border border-dashed border-canvas-border p-4 text-sm text-text-muted">
          {ports.length === 0 ? "Nothing is listening on any TCP port." : "No port matches the filter."}
        </p>
      )}

      {shown.length > 0 && (
        <div className="min-h-0 flex-1 overflow-auto">
          <Table aria-label="Listening ports">
            <thead>
              <tr>
                <TableHead>Port</TableHead>
                <TableHead>Address</TableHead>
                <TableHead>Held by</TableHead>
                <TableHead>Belongs to</TableHead>
                <TableHead>Expected by</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </tr>
            </thead>
            <tbody>
              {shown.map((entry) => (
                <PortRow key={entry.port} entry={entry} onTerminate={setTarget} />
              ))}
            </tbody>
          </Table>
        </div>
      )}

      <ConfirmDialog
        open={target !== null}
        title={
          target?.holder.managed
            ? `Stop ${target.holder.name ?? "the process"} (PID ${target.holder.pid})?`
            : "Terminate a process the portal did not start?"
        }
        description={target ? terminateDescription(target) : ""}
        confirmLabel={target?.holder.managed ? "Stop" : "Terminate it"}
        danger
        onConfirm={() => target && terminate(target)}
        onOpenChange={(open) => !open && setTarget(null)}
      />
    </div>
  );
}

function PortRow({ entry, onTerminate }: { entry: PortEntry; onTerminate: (target: Target) => void }) {
  const holder = entry.holders[0];
  return (
    <TableRow>
      <TableCell className="font-mono font-medium">{entry.port}</TableCell>
      <TableCell className="font-mono text-xs text-text-muted">
        {entry.sockets.map((s) => (s.family === 6 ? `[${s.address}]` : s.address)).join(", ")}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {entry.holders.length === 0 ? (
          <span className="text-text-faint" title="The OS does not reveal the owner to this user">
            Not visible
          </span>
        ) : (
          entry.holders.map((h) => (
            <div key={h.pid}>
              {h.name ?? "Process"} <span className="font-mono text-xs text-text-faint">PID {h.pid}</span>
            </div>
          ))
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {entry.holders.length === 0
          ? "—"
          : entry.holders.map((h) => (
              <div key={h.pid}>
                <HolderOwner holder={h} />
              </div>
            ))}
      </TableCell>
      <TableCell className="text-sm">
        {entry.expectedBy.length === 0
          ? "—"
          : entry.expectedBy.map((e) => (
              <div key={e.actionId}>
                <Link to={`/projects/${e.projectId}`} className="text-accent hover:underline">
                  {e.projectName} › {e.actionName}
                </Link>
              </div>
            ))}
      </TableCell>
      <TableCell className="whitespace-nowrap text-right">
        <div className="flex justify-end gap-1">
          {entry.url && (
            <Button size="sm" variant="ghost" onClick={() => window.open(entry.url!, "_blank", "noopener,noreferrer")}>
              Open
            </Button>
          )}
          {holder && holder.startedAt !== null && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onTerminate({ port: entry.port, holder: { ...holder, startedAt: holder.startedAt! } })}
            >
              {holder.managed ? "Stop" : "Terminate…"}
            </Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

function HolderOwner({ holder }: { holder: PortHolder }) {
  if (!holder.managed || !holder.owner) return <Badge>Not started by the portal</Badge>;
  if (holder.owner.kind === "terminal") {
    return (
      <Link to="/terminals" className="text-accent hover:underline">
        Terminal · {holder.owner.profileName}
      </Link>
    );
  }
  return (
    <Link to={`/projects/${holder.owner.projectId}`} className="text-accent hover:underline">
      {holder.owner.projectName} › {holder.owner.actionName}
    </Link>
  );
}

function terminateDescription({ port, holder }: Target): string {
  const who = `${holder.name ?? "This process"} (PID ${holder.pid})`;
  if (holder.managed) {
    return `${who} holds port ${port}. It and the processes it started are asked to exit, and forced if they have not after a few seconds.`;
  }
  return (
    `${who} holds port ${port}, but the portal did not start it — it may belong to another application, ` +
    "which could lose unsaved work. Only this process is terminated. Continue only if you know what it is."
  );
}

/** "Is this port free?" — with who holds it and free alternatives when it is not (FR-016). */
function PortChecker() {
  const [value, setValue] = useState("");
  const [result, setResult] = useState<PortCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      setError("Enter a port between 1 and 65535");
      setResult(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setResult(await checkPort(port));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const holder = result?.entry?.holders[0];
  return (
    <form onSubmit={submit} className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2">
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Port"
          aria-label="Port to check"
          inputMode="numeric"
          className="h-8 w-24 font-mono"
        />
        <Button size="sm" type="submit" variant="secondary" disabled={busy || !value.trim()}>
          {busy ? "Checking…" : "Check"}
        </Button>
      </div>
      {error && <p className="text-xs text-status-danger">{error}</p>}
      {result && (
        <p className="text-xs text-text-muted" role="status">
          {result.free ? (
            <span className="text-status-success">Port {result.port} is free.</span>
          ) : (
            <>
              <span className="text-status-warning">Port {result.port} is in use</span>
              {holder ? ` by ${holder.name ?? "a process"} (PID ${holder.pid})` : ""}. Free:{" "}
              <span className="font-mono">{result.suggestions.join(", ")}</span>
            </>
          )}
        </p>
      )}
    </form>
  );
}
