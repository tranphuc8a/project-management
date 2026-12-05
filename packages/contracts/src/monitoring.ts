import { z } from 'zod';
import type { ApiErrorCode } from './errors';
import type { EventSeverityDto, FirstErrorLocationDto } from './notifications';

/** Metric kinds sampled by the portal. A metric that cannot be read is reported, never invented. */
export const METRIC_KINDS = [
  'system.cpu_percent',
  'system.memory_percent',
  'system.disk_percent',
  'executions.running',
  'executions.queued',
  'processes.managed',
  'processes.orphan',
  'ports.listening',
] as const;

export const MetricKindSchema = z.enum(METRIC_KINDS);

export const MetricsSeriesQuerySchema = z.object({
  kind: MetricKindSchema,
  from: z.coerce.number().int().min(0).optional(),
  to: z.coerce.number().int().min(0).optional(),
  maxPoints: z.coerce.number().int().min(1).max(2000).default(120),
});

export const DashboardQuerySchema = z.object({
  /** Failures newer than this many minutes count as recent. Default 60. */
  recentMinutes: z.coerce.number().int().min(1).max(10_080).default(60),
});

export type MetricKindDto = z.infer<typeof MetricKindSchema>;
export type MetricsSeriesQuery = z.infer<typeof MetricsSeriesQuerySchema>;
export type DashboardQuery = z.infer<typeof DashboardQuerySchema>;

export const MonitoringErrorCodeSchema = z.enum(['PROJECT_NOT_FOUND', 'EXECUTION_NOT_FOUND']);
export type MonitoringErrorCode = z.infer<typeof MonitoringErrorCodeSchema>;
export const MONITORING_ERROR_API_CODE: Record<MonitoringErrorCode, ApiErrorCode> = {
  PROJECT_NOT_FOUND: 'NOT_FOUND',
  EXECUTION_NOT_FOUND: 'NOT_FOUND',
};

/** A metric reading: a real number, or an explicit statement that it could not be read. */
export type MetricReadingDto =
  { available: true; value: number; ts: number } | { available: false; reason: string };

export interface MetricPointDto {
  ts: number;
  value: number;
}

export interface MetricsSeriesDto {
  kind: string;
  points: MetricPointDto[];
  from: number | null;
  to: number | null;
  /** True when points are bucket averages (the range held more than `maxPoints`). */
  downsampled: boolean;
  /** Stored samples in the range before downsampling. */
  samples: number;
  /** Most recent stored sample of this kind (any time), or null when none exists. */
  latest: MetricPointDto | null;
}

export interface SampleResultDto {
  ts: number;
  stored: number;
  unavailable: { kind: string; reason: string }[];
}

/**
 * `live`: just read. `last-known`: reading failed now; `asOf` is when the shown values were read.
 * `unavailable`: reading failed and nothing was read before.
 */
export type SourceStatusDto = 'live' | 'last-known' | 'unavailable';

export interface ExecutionBriefDto {
  id: string;
  projectId: string;
  actionName: string;
  state: string;
  exitCode: number | null;
  endedAt: number | null;
  durationMs: number | null;
}

export interface ExecutionsSummaryDto {
  running: number;
  queued: number;
  /** Failed or timed-out executions that ended within `recentWindowMs`. */
  recentFailed: number;
  recentWindowMs: number;
  recentFailures: ExecutionBriefDto[];
}

export interface ProcessesSummaryDto {
  status: SourceStatusDto;
  asOf: number | null;
  reason: string | null;
  managed: number;
  orphan: number;
  lost: number;
}

export interface PortConflictDto {
  port: number;
  /** Projects that expect the port. */
  projectIds: string[];
  owner: { pid: number; command: string; managed: boolean } | null;
}

export interface PortsSummaryDto {
  status: SourceStatusDto;
  asOf: number | null;
  reason: string | null;
  listening: number;
  conflicts: PortConflictDto[];
}

export interface WorkspaceBriefDto {
  id: string;
  name: string;
  state: 'idle' | 'starting' | 'running' | 'unconfigured';
  /** Members with a live execution. */
  activeMembers: number;
  members: number;
  /** State of the latest finished start run, if any. */
  lastRunStatus: string | null;
}

export interface WorkspacesSummaryDto {
  total: number;
  active: number;
  items: WorkspaceBriefDto[];
}

export interface SystemSummaryDto {
  cpu: MetricReadingDto;
  memory: MetricReadingDto;
  disk: MetricReadingDto;
  platform: string;
  uptimeSeconds: number;
}

/**
 * Stable codes of `AlertDto.titleKey` / `detailKey`; `params` holds the values the wording needs
 * (`action`, `count`, `port`, `command`, `pid`, `code`, `metric`, `value`, `limit`).
 */
export const ALERT_TITLE_KEYS = [
  'execution_failed',
  'execution_timed_out',
  'process_orphans',
  'port_in_use',
  'threshold_cpu',
  'threshold_memory',
  'threshold_disk',
] as const;
export type AlertTitleKeyDto = (typeof ALERT_TITLE_KEYS)[number];

export const ALERT_DETAIL_KEYS = [
  'execution_exit_code',
  'execution_no_exit_code',
  'orphans_unowned',
  'port_owner',
  'port_other_process',
  'threshold_limit',
] as const;
export type AlertDetailKeyDto = (typeof ALERT_DETAIL_KEYS)[number];

/** An actionable alert derived from current state. `executionId` links to the failed execution. */
export interface AlertDto {
  id: string;
  kind: 'execution_failed' | 'process_orphan' | 'port_conflict' | 'threshold';
  severity: EventSeverityDto;
  /** English text; the fallback when the client does not know `titleKey`. */
  title: string;
  detail: string;
  titleKey?: AlertTitleKeyDto;
  detailKey?: AlertDetailKeyDto;
  params?: Record<string, string | number>;
  projectId: string | null;
  executionId: string | null;
  at: number | null;
}

export interface DashboardSummaryDto {
  generatedAt: number;
  system: SystemSummaryDto;
  projects: { total: number; archived: number };
  executions: ExecutionsSummaryDto;
  processes: ProcessesSummaryDto;
  ports: PortsSummaryDto;
  workspaces: WorkspacesSummaryDto;
  notifications: { unread: number };
  alerts: AlertDto[];
}

export interface ProjectSummaryDto {
  projectId: string;
  name: string;
  executions: {
    running: number;
    queued: number;
    recentFailed: number;
    recentWindowMs: number;
    last: ExecutionBriefDto | null;
    recentFailures: ExecutionBriefDto[];
  };
  processes: { status: SourceStatusDto; asOf: number | null; reason: string | null; count: number };
  ports: PortsSummaryDto;
  notifications: { unread: number };
}

export interface ExecutionSummaryDto extends ExecutionBriefDto {
  actionId: string;
  startedAt: number | null;
  queuedAt: number;
  /** First error line of a failed/timed-out execution (SC-004); null when none was found. */
  firstError: FirstErrorLocationDto | null;
}
