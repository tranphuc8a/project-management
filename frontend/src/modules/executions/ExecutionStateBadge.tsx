import { Badge } from "../../design-system/badge";
import type { ExecutionState } from "../../api/executions";

const STATE_META: Record<ExecutionState, { label: string; tone: "neutral" | "info" | "success" | "warning" | "danger" }> =
  {
    pending: { label: "Pending", tone: "neutral" },
    queued: { label: "Queued", tone: "neutral" },
    starting: { label: "Starting", tone: "info" },
    running: { label: "Running", tone: "info" },
    succeeded: { label: "Succeeded", tone: "success" },
    failed: { label: "Failed", tone: "danger" },
    cancelled: { label: "Cancelled", tone: "warning" },
    timed_out: { label: "Timed out", tone: "danger" },
  };

export function ExecutionStateBadge({ state }: { state: ExecutionState }) {
  const meta = STATE_META[state];
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function formatDuration(startedAt: string | null, endedAt: string | null, now = Date.now()): string {
  if (!startedAt) return "—";
  const ms = (endedAt ? Date.parse(endedAt) : now) - Date.parse(startedAt);
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
