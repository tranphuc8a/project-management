import { useEffect, useState } from "react";
import { Badge } from "../design-system/badge";
import { useConnectionState } from "../state/connectionState";
import { getSystemInfo, type SystemInfoDto } from "../api/client";

const STATUS_LABEL: Record<string, { label: string; tone: "success" | "warning" | "danger" | "info" }> = {
  connecting: { label: "Connecting…", tone: "info" },
  connected: { label: "Connected", tone: "success" },
  reconnecting: { label: "Reconnecting…", tone: "warning" },
  disconnected: { label: "Disconnected", tone: "danger" },
};

export function StatusBar() {
  const status = useConnectionState((s) => s.status);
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
      <div className="flex items-center gap-3">
        <span>0 processes</span>
        <span>0 ports</span>
        <span>0 executions</span>
      </div>
    </footer>
  );
}
