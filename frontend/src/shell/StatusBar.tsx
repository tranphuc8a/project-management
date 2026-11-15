import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Badge } from "../design-system/badge";
import { useConnectionState } from "../state/connectionState";
import { useExecutions } from "../state/executions";
import { isActive } from "../api/executions";
import { getSystemInfo, type SystemInfoDto } from "../api/client";

const STATUS_LABEL: Record<string, { label: string; tone: "success" | "warning" | "danger" | "info" }> = {
  connecting: { label: "Connecting…", tone: "info" },
  connected: { label: "Connected", tone: "success" },
  reconnecting: { label: "Reconnecting…", tone: "warning" },
  disconnected: { label: "Disconnected", tone: "danger" },
};

export function StatusBar() {
  const status = useConnectionState((s) => s.status);
  const activeExecutions = useExecutions(
    (s) => Object.values(s.executions).filter((e) => isActive(e.state)).length,
  );
  const [systemInfo, setSystemInfo] = useState<SystemInfoDto | null>(null);

  useEffect(() => {
    getSystemInfo()
      .then(setSystemInfo)
      .catch(() => setSystemInfo(null));
  }, []);

  const statusMeta = STATUS_LABEL[status] ?? STATUS_LABEL.disconnected;

  return (
    <footer className="flex h-6 items-center justify-between border-t border-canvas-border bg-canvas-subtle px-3 text-xs text-text-muted">
      <div className="flex items-center gap-3">
        <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
        {systemInfo && <span className="capitalize">{systemInfo.platform}</span>}
      </div>
      {/* Process and port counts arrive with the Process/Port Management phase — not shown as fake zeros. */}
      <Link to="/executions" className="hover:text-text">
        {activeExecutions === 0 ? "No active executions" : `${activeExecutions} active execution${activeExecutions === 1 ? "" : "s"}`}
      </Link>
    </footer>
  );
}
