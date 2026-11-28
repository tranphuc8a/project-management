import type {
  ApiDataResponse,
  DashboardSummaryDto,
  ExecutionSummaryDto,
  MetricKindDto,
  MetricsSeriesDto,
  ProjectSummaryDto,
  SampleResultDto,
  SystemSummaryDto,
} from '@dwp/contracts';
import { apiRequest } from './client';
import { toQueryString } from './executions';

// Client of docs/18-monitoring-files-backup-contract.md (Analytics / Monitoring). A metric that
// cannot be read is reported by the server as `available:false`; callers never invent a number.

export type MetricSeriesParams = {
  kind: MetricKindDto;
  from?: number;
  to?: number;
  maxPoints?: number;
};

export const analyticsKeys = {
  all: ['analytics'] as const,
  dashboard: (recentMinutes: number) => ['analytics', 'dashboard', recentMinutes] as const,
  system: ['analytics', 'system'] as const,
  project: (projectId: string, recentMinutes: number) =>
    ['analytics', 'project', projectId, recentMinutes] as const,
  execution: (executionId: string) => ['analytics', 'execution', executionId] as const,
  series: (params: MetricSeriesParams) => ['analytics', 'series', params] as const,
};

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

const seg = encodeURIComponent;

export const getDashboard = (recentMinutes?: number) =>
  unwrap(
    apiRequest<ApiDataResponse<DashboardSummaryDto>>(
      `/analytics/dashboard${toQueryString({ recentMinutes })}`,
    ),
  );

export const getSystemSummary = () =>
  unwrap(apiRequest<ApiDataResponse<SystemSummaryDto>>('/analytics/system'));

export const getProjectSummary = (projectId: string, recentMinutes?: number) =>
  unwrap(
    apiRequest<ApiDataResponse<ProjectSummaryDto>>(
      `/analytics/projects/${seg(projectId)}${toQueryString({ recentMinutes })}`,
    ),
  );

/** `firstError` of a failed/timed-out execution tells the UI which output line to jump to. */
export const getExecutionSummary = (executionId: string) =>
  unwrap(
    apiRequest<ApiDataResponse<ExecutionSummaryDto>>(`/analytics/executions/${seg(executionId)}`),
  );

export const getMetricSeries = (params: MetricSeriesParams) =>
  unwrap(
    apiRequest<ApiDataResponse<MetricsSeriesDto>>(
      `/analytics/metrics/series${toQueryString({
        kind: params.kind,
        from: params.from,
        to: params.to,
        maxPoints: params.maxPoints,
      })}`,
    ),
  );

/** Takes one extra sample now; concurrent calls share one reading on the server. */
export const sampleMetrics = () =>
  unwrap(
    apiRequest<ApiDataResponse<SampleResultDto>>('/analytics/metrics/sample', { method: 'POST' }),
  );
