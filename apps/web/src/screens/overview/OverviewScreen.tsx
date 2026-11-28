import { ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Button, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AlertDto,
  ExecutionBriefDto,
  ExecutionStateDto,
  FirstErrorLocationDto,
  MetricKindDto,
} from '@dwp/contracts';
import { analyticsKeys, getDashboard, getMetricSeries, sampleMetrics } from '../../api/analytics';
import { listProjects, projectKeys } from '../../api/projects';
import { useRealtimeStatus } from '../../api/useRealtime';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { AppLink } from '../../shell/AppLink';
import { formatTimestamp } from '../environments/env-model';
import { formatDuration } from '../executions/execution-state';
import { ExecutionStatus } from '../projects/ExecutionStatus';
import { ownerKindLabels } from '../ports/port-model';
import { processStatusLabels } from '../processes/process-model';
import { SeverityTag } from '../notifications/SeverityTag';
import { MetricCard } from './MetricCard';
import {
  alertExecutionIds,
  alertLink,
  describeNoConflicts,
  describeSource,
  formatUptime,
  metricView,
  normalizeDashboard,
  sortAlerts,
  sourceStat,
  sourceStatusLabels,
} from './overview-model';
import { executionErrorPath } from '../executions/output-focus';
import { useFirstErrorClick, useFirstErrors } from './useFirstErrors';
import '../executions/executions.css';
import '../projects/projects.css';
import './overview.css';

const RECENT_MINUTES = 60;
const SERIES_POINTS = 60;

function useSeries(kind: MetricKindDto, pollMs: number) {
  return useQuery({
    queryKey: analyticsKeys.series({ kind, maxPoints: SERIES_POINTS }),
    queryFn: () => getMetricSeries({ kind, maxPoints: SERIES_POINTS }),
    refetchInterval: pollMs,
    retry: false,
  });
}

function Stat({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="dwp-ov-stat">
      <dt>{label}</dt>
      <dd>
        <span className="dwp-ov-stat-value">{value}</span>
        {hint ? <span className="dwp-ov-stat-hint">{hint}</span> : null}
      </dd>
    </div>
  );
}

function SourceNote({
  status,
  asOf,
  reason,
}: {
  status: 'live' | 'last-known' | 'unavailable';
  asOf: number | null;
  reason: string | null;
}) {
  return (
    <p className="dwp-ov-note" data-source-status={status}>
      <strong>{sourceStatusLabels[status]}.</strong>{' '}
      {describeSource(status, asOf, reason, formatTimestamp)}
    </p>
  );
}

function FailureRow({
  brief,
  projectName,
  firstError,
}: {
  brief: ExecutionBriefDto;
  projectName: string;
  firstError: FirstErrorLocationDto | null | undefined;
}) {
  const clickFor = useFirstErrorClick();
  return (
    <li className="dwp-exec-row">
      <div className="dwp-exec-row-main">
        <AppLink
          className="dwp-ov-link"
          to={executionErrorPath(brief.id, firstError)}
          onClick={clickFor(brief.id, firstError)}
          aria-label={`Mở execution ${brief.actionName} của ${projectName}${
            firstError ? `, tới dòng lỗi đầu tiên #${firstError.seq}` : ''
          }`}
        >
          {brief.actionName}
        </AppLink>
        <span className="dwp-exec-row-meta">{projectName}</span>
      </div>
      <div className="dwp-exec-row-meta">
        <ExecutionStatus state={brief.state as ExecutionStateDto} />
        {brief.exitCode !== null ? <span>exit {brief.exitCode}</span> : null}
        <span>{formatTimestamp(brief.endedAt)}</span>
        {brief.durationMs !== null ? <span>{formatDuration(brief.durationMs)}</span> : null}
      </div>
    </li>
  );
}

function AlertsPanel({
  alerts,
  projectName,
  firstErrors,
}: {
  alerts: readonly AlertDto[];
  projectName: (id: string | null) => string | null;
  firstErrors: ReadonlyMap<string, FirstErrorLocationDto | null | undefined>;
}) {
  const clickFor = useFirstErrorClick();
  return (
    <section className="dwp-exec-panel" aria-labelledby="alerts-heading">
      <Typography.Title level={2} id="alerts-heading" className="dwp-exec-heading">
        Cảnh báo ({alerts.length})
      </Typography.Title>
      {alerts.length === 0 ? (
        <EmptyState
          compact
          title="Không có cảnh báo"
          description="Không có execution lỗi gần đây, process mất theo dõi, xung đột cổng hay ngưỡng vượt."
        />
      ) : (
        <ul className="dwp-exec-list" aria-label="Danh sách cảnh báo">
          {alerts.map((alert) => {
            const firstError = alert.executionId ? firstErrors.get(alert.executionId) : null;
            const link = alertLink(alert, firstError);
            const project = projectName(alert.projectId);
            return (
              <li key={alert.id} className="dwp-exec-row dwp-ov-alert" data-alert-kind={alert.kind}>
                <div className="dwp-exec-row-main">
                  <div className="dwp-exec-row-meta">
                    <SeverityTag severity={alert.severity} />
                    <strong className="dwp-ov-alert-title">{alert.title}</strong>
                  </div>
                  <Typography.Text type="secondary" className="dwp-ov-detail">
                    {alert.detail}
                  </Typography.Text>
                  <span className="dwp-exec-row-meta">
                    {project ? `${project} · ` : ''}
                    {formatTimestamp(alert.at)}
                  </span>
                </div>
                {link ? (
                  <AppLink
                    className="dwp-ov-link dwp-ov-alert-link"
                    to={link.to}
                    {...(alert.executionId && alert.kind === 'execution_failed'
                      ? { onClick: clickFor(alert.executionId, firstError) }
                      : {})}
                    data-direct={link.direct ? 'true' : 'false'}
                    aria-label={`${link.label}: ${alert.title}`}
                  >
                    {link.label}
                  </AppLink>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** `/`: the dashboard. Every figure comes from `GET /analytics/dashboard` (docs/18). */
export function OverviewScreen() {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const pollMs = connected ? 30_000 : 10_000;

  const dashboard = useQuery({
    queryKey: analyticsKeys.dashboard(RECENT_MINUTES),
    queryFn: () => getDashboard(RECENT_MINUTES),
    refetchInterval: pollMs,
    select: normalizeDashboard,
  });
  const cpu = useSeries('system.cpu_percent', pollMs);
  const memory = useSeries('system.memory_percent', pollMs);
  const disk = useSeries('system.disk_percent', pollMs);
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true }),
    queryFn: () => listProjects({ includeArchived: true }),
    retry: false,
  });
  const names = new Map((projects.data?.data ?? []).map((project) => [project.id, project.name]));
  const projectName = (id: string | null) => (id ? (names.get(id) ?? id) : null);

  const data = dashboard.data;
  const alerts = data ? sortAlerts(data.alerts) : [];
  const failureIds = data ? data.executions.recentFailures.map((failure) => failure.id) : [];
  const firstErrorIds = [...new Set([...alertExecutionIds(alerts), ...failureIds])].slice(0, 12);
  const firstErrors = useFirstErrors(firstErrorIds);

  const sample = useMutation({
    mutationFn: sampleMetrics,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: analyticsKeys.all }),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: analyticsKeys.all });

  const refreshFailed = dashboard.isRefetchError;
  const retryDashboard = () => void dashboard.refetch();
  const refreshError = dashboard.error;
  if (dashboard.isPending) return <LoadingState label="Đang tải tổng quan" />;
  if (!data) {
    return (
      <ErrorState
        title="Không tải được tổng quan"
        description={refreshError?.message ?? 'Máy chủ không trả về dữ liệu tổng quan.'}
        onRetry={() => void dashboard.refetch()}
      />
    );
  }

  const system = data.system;
  const failedWindow = Math.round(
    (data.executions.recentWindowMs ?? RECENT_MINUTES * 60_000) / 60_000,
  );
  const nothingToShow =
    data.projects.total === 0 && data.workspaces.total === 0 && alerts.length === 0;

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-projects-toolbar">
        <Typography.Text type="secondary" role="status">
          Cập nhật lúc {formatTimestamp(data.generatedAt)}
          {dashboard.isFetching ? ' · đang làm mới…' : ''}
        </Typography.Text>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<ThunderboltOutlined aria-hidden="true" />}
          loading={sample.isPending}
          onClick={() => sample.mutate()}
        >
          Lấy mẫu metric ngay
        </Button>
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={dashboard.isFetching}
          onClick={refresh}
        >
          Làm mới
        </Button>
      </div>
      {refreshFailed ? (
        <InlineError
          title="Không làm mới được tổng quan"
          description={`${refreshError?.message ?? 'Lỗi không rõ'} Đang hiện dữ liệu lần tải trước.`}
          onRetry={retryDashboard}
        />
      ) : null}
      {sample.isError ? (
        <InlineError title="Không lấy được mẫu metric" description={sample.error.message} />
      ) : null}
      {sample.isSuccess && sample.data.unavailable.length > 0 ? (
        <InlineError
          title="Một số metric không đọc được"
          description={sample.data.unavailable
            .map((item) => `${item.kind}: ${item.reason}`)
            .join('; ')}
        />
      ) : null}

      {nothingToShow ? (
        <EmptyState
          compact
          title="Chưa có dữ liệu để theo dõi"
          description="Thêm project hoặc workspace để tổng quan hiện execution, process và cổng."
          action={
            <AppLink className="dwp-ov-link" to="/projects">
              Mở Projects
            </AppLink>
          }
        />
      ) : null}

      <AlertsPanel alerts={alerts} projectName={projectName} firstErrors={firstErrors} />

      <section aria-labelledby="system-heading" className="dwp-exec-panel">
        <Typography.Title level={2} id="system-heading" className="dwp-exec-heading">
          Hệ thống
        </Typography.Title>
        <Typography.Text type="secondary">
          {system.platform} · bật máy {formatUptime(system.uptimeSeconds)}. Số liệu không đọc được
          sẽ ghi rõ là không khả dụng, không có số giả.
        </Typography.Text>
        <div className="dwp-ov-grid">
          <MetricCard
            id="metric-cpu"
            label="CPU"
            view={metricView(system.cpu, cpu.data)}
            points={cpu.data?.points}
          />
          <MetricCard
            id="metric-memory"
            label="RAM"
            view={metricView(system.memory, memory.data)}
            points={memory.data?.points}
          />
          <MetricCard
            id="metric-disk"
            label="Ổ đĩa"
            view={metricView(system.disk, disk.data)}
            points={disk.data?.points}
          />
        </div>
      </section>

      <div className="dwp-ov-grid dwp-ov-grid-wide">
        <section className="dwp-exec-panel" aria-labelledby="exec-heading">
          <Typography.Title level={2} id="exec-heading" className="dwp-exec-heading">
            Executions
          </Typography.Title>
          <dl className="dwp-ov-stats">
            <Stat label="Đang chạy" value={data.executions.running} />
            <Stat label="Trong hàng đợi" value={data.executions.queued} />
            <Stat
              label="Lỗi gần đây"
              value={data.executions.recentFailed}
              hint={`trong ${failedWindow} phút`}
            />
          </dl>
          {data.executions.recentFailures.length === 0 ? (
            <Typography.Text type="secondary">
              Không có execution lỗi trong {failedWindow} phút qua.
            </Typography.Text>
          ) : (
            <ul className="dwp-exec-list" aria-label="Execution lỗi gần đây">
              {data.executions.recentFailures.map((brief) => (
                <FailureRow
                  key={brief.id}
                  brief={brief}
                  projectName={projectName(brief.projectId) ?? brief.projectId}
                  firstError={firstErrors.get(brief.id)}
                />
              ))}
            </ul>
          )}
          <AppLink className="dwp-ov-link" to="/executions">
            Mở danh sách Executions
          </AppLink>
        </section>

        <section className="dwp-exec-panel" aria-labelledby="proc-heading">
          <Typography.Title level={2} id="proc-heading" className="dwp-exec-heading">
            Processes
          </Typography.Title>
          <dl className="dwp-ov-stats">
            {(
              [
                [processStatusLabels.managed, data.processes.managed],
                [processStatusLabels.orphan, data.processes.orphan],
                [processStatusLabels.lost, data.processes.lost],
              ] as const
            ).map(([label, value]) => {
              const stat = sourceStat(
                data.processes.status,
                value,
                data.processes.asOf,
                formatTimestamp,
              );
              return (
                <Stat
                  key={label}
                  label={label}
                  value={stat.value}
                  {...(stat.hint ? { hint: stat.hint } : {})}
                />
              );
            })}
          </dl>
          <SourceNote
            status={data.processes.status}
            asOf={data.processes.asOf}
            reason={data.processes.reason}
          />
          <AppLink className="dwp-ov-link" to="/processes">
            Mở Processes
          </AppLink>
        </section>

        <section className="dwp-exec-panel" aria-labelledby="ports-heading">
          <Typography.Title level={2} id="ports-heading" className="dwp-exec-heading">
            Cổng
          </Typography.Title>
          <dl className="dwp-ov-stats">
            {(
              [
                ['Đang lắng nghe', data.ports.listening],
                ['Xung đột', data.ports.conflicts.length],
              ] as const
            ).map(([label, value]) => {
              const stat = sourceStat(data.ports.status, value, data.ports.asOf, formatTimestamp);
              return (
                <Stat
                  key={label}
                  label={label}
                  value={stat.value}
                  {...(stat.hint ? { hint: stat.hint } : {})}
                />
              );
            })}
          </dl>
          <SourceNote
            status={data.ports.status}
            asOf={data.ports.asOf}
            reason={data.ports.reason}
          />
          {data.ports.conflicts.length > 0 && data.ports.status !== 'unavailable' ? (
            <ul className="dwp-exec-list" aria-label="Cổng xung đột">
              {data.ports.conflicts.map((conflict) => (
                <li key={conflict.port} className="dwp-exec-row">
                  <div className="dwp-exec-row-main">
                    <strong>Cổng {conflict.port}</strong>
                    <span className="dwp-exec-row-meta">
                      {conflict.owner
                        ? `${conflict.owner.managed ? ownerKindLabels.managed : ownerKindLabels.unmanaged} · ${conflict.owner.command} (PID ${conflict.owner.pid})`
                        : 'Không xác định được process đang giữ cổng'}
                    </span>
                    <span className="dwp-exec-row-meta">
                      Project cần cổng:{' '}
                      {conflict.projectIds.map((id) => projectName(id) ?? id).join(', ') || '—'}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Typography.Text type="secondary" data-conflicts-note={data.ports.status}>
              {describeNoConflicts(data.ports.status, data.ports.asOf, formatTimestamp)}
            </Typography.Text>
          )}
          <AppLink className="dwp-ov-link" to="/ports">
            Mở Ports
          </AppLink>
        </section>

        <section className="dwp-exec-panel" aria-labelledby="ws-heading">
          <Typography.Title level={2} id="ws-heading" className="dwp-exec-heading">
            Workspaces
          </Typography.Title>
          <dl className="dwp-ov-stats">
            <Stat label="Tổng" value={data.workspaces.total} />
            <Stat label="Đang hoạt động" value={data.workspaces.active} />
            <Stat
              label="Project"
              value={data.projects.total}
              hint={`${data.projects.archived} đã lưu trữ`}
            />
          </dl>
          {data.workspaces.items.length === 0 ? (
            <Typography.Text type="secondary">Chưa có workspace nào.</Typography.Text>
          ) : (
            <ul className="dwp-exec-list" aria-label="Workspace">
              {data.workspaces.items.map((workspace) => (
                <li key={workspace.id} className="dwp-exec-row">
                  <div className="dwp-exec-row-main">
                    <AppLink
                      className="dwp-ov-link"
                      to={`/workspaces/${encodeURIComponent(workspace.id)}`}
                    >
                      {workspace.name}
                    </AppLink>
                    <span className="dwp-exec-row-meta">
                      {workspace.activeMembers}/{workspace.members} member đang chạy
                      {workspace.lastRunStatus
                        ? ` · lần chạy cuối: ${workspace.lastRunStatus}`
                        : ''}
                    </span>
                  </div>
                  <span className="dwp-exec-row-meta">{workspaceStateLabel(workspace.state)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function workspaceStateLabel(state: 'idle' | 'starting' | 'running' | 'unconfigured'): string {
  switch (state) {
    case 'running':
      return 'Đang chạy';
    case 'starting':
      return 'Đang khởi động';
    case 'unconfigured':
      return 'Chưa cấu hình';
    default:
      return 'Rảnh';
  }
}
