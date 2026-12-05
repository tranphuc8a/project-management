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
import {
  EmptyState,
  ErrorState,
  InlineError,
  LoadingState,
  TruncatedText,
} from '../../design-system';
import { describeError, useT } from '../../i18n';
import { AppLink } from '../../shell/AppLink';
import { formatTimestamp } from '../environments/env-model';
import { formatDuration } from '../executions/execution-state';
import { ExecutionStatus } from '../projects/ExecutionStatus';
import { ownerKindLabels } from '../ports/port-model';
import { processStatusLabels } from '../processes/process-model';
import { SeverityTag } from '../notifications/SeverityTag';
import { MetricCard } from './MetricCard';
import {
  alertDetail,
  alertExecutionIds,
  alertLink,
  alertTitle,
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
  const { t } = useT();
  const clickFor = useFirstErrorClick();
  return (
    <li className="dwp-exec-row">
      <div className="dwp-exec-row-main">
        <AppLink
          className="dwp-ov-link"
          to={executionErrorPath(brief.id, firstError)}
          onClick={clickFor(brief.id, firstError)}
          aria-label={`${t('overview.exec.openAria', { action: brief.actionName, project: projectName })}${
            firstError ? t('overview.exec.openAriaFirstError', { seq: firstError.seq }) : ''
          }`}
        >
          {brief.actionName}
        </AppLink>
        <span className="dwp-exec-row-meta">{projectName}</span>
      </div>
      <div className="dwp-exec-row-meta">
        <ExecutionStatus state={brief.state as ExecutionStateDto} />
        {brief.exitCode !== null ? (
          <span>{t('overview.exec.exit', { code: brief.exitCode })}</span>
        ) : null}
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
  const { t } = useT();
  const clickFor = useFirstErrorClick();
  return (
    <section className="dwp-exec-panel" aria-labelledby="alerts-heading">
      <Typography.Title level={2} id="alerts-heading" className="dwp-exec-heading">
        {t('overview.alerts.title', { n: alerts.length })}
      </Typography.Title>
      {alerts.length === 0 ? (
        <EmptyState
          compact
          title={t('overview.alerts.none')}
          description={t('overview.alerts.noneDesc')}
        />
      ) : (
        <ul className="dwp-exec-list" aria-label={t('overview.alerts.list')}>
          {alerts.map((alert) => {
            const firstError = alert.executionId ? firstErrors.get(alert.executionId) : null;
            const link = alertLink(alert, firstError);
            const project = projectName(alert.projectId);
            return (
              <li key={alert.id} className="dwp-exec-row dwp-ov-alert" data-alert-kind={alert.kind}>
                <div className="dwp-exec-row-main">
                  <div className="dwp-exec-row-meta">
                    <SeverityTag severity={alert.severity} />
                    <strong className="dwp-ov-alert-title">{alertTitle(alert)}</strong>
                  </div>
                  <TruncatedText
                    className="dwp-ov-detail"
                    text={alertDetail(alert)}
                    lines={3}
                    secondary
                  />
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
                    aria-label={t('overview.alert.linkAria', {
                      link: link.label,
                      title: alertTitle(alert),
                    })}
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
  const { t } = useT();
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
  if (dashboard.isPending) return <LoadingState label={t('overview.loading')} />;
  if (!data) {
    return (
      <ErrorState
        title={t('overview.loadFailed')}
        description={refreshError ? describeError(refreshError).description : t('overview.noData')}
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
          {t('overview.updatedAt', { when: formatTimestamp(data.generatedAt) })}
          {dashboard.isFetching ? t('overview.refreshing') : ''}
        </Typography.Text>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<ThunderboltOutlined aria-hidden="true" />}
          loading={sample.isPending}
          onClick={() => sample.mutate()}
        >
          {t('overview.sampleNow')}
        </Button>
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={dashboard.isFetching}
          onClick={refresh}
        >
          {t('overview.refresh')}
        </Button>
      </div>
      {refreshFailed ? (
        <InlineError
          title={t('overview.refreshFailed')}
          description={t('overview.refreshFailedDesc', {
            message: refreshError
              ? describeError(refreshError).description
              : t('overview.unknownError'),
          })}
          onRetry={retryDashboard}
        />
      ) : null}
      {sample.isError ? (
        <InlineError
          title={t('overview.sampleFailed')}
          description={describeError(sample.error).description}
        />
      ) : null}
      {sample.isSuccess && sample.data.unavailable.length > 0 ? (
        <InlineError
          title={t('overview.sampleUnavailable')}
          description={sample.data.unavailable
            .map((item) => `${item.kind}: ${item.reason}`)
            .join('; ')}
        />
      ) : null}

      {nothingToShow ? (
        <EmptyState
          compact
          title={t('overview.empty.title')}
          description={t('overview.empty.desc')}
          action={
            <AppLink className="dwp-ov-link" to="/projects">
              {t('overview.empty.open')}
            </AppLink>
          }
        />
      ) : null}

      <AlertsPanel alerts={alerts} projectName={projectName} firstErrors={firstErrors} />

      <section aria-labelledby="system-heading" className="dwp-exec-panel">
        <Typography.Title level={2} id="system-heading" className="dwp-exec-heading">
          {t('overview.system.title')}
        </Typography.Title>
        <Typography.Text type="secondary">
          {t('overview.system.note', {
            platform: system.platform,
            uptime: formatUptime(system.uptimeSeconds),
          })}
        </Typography.Text>
        <div className="dwp-ov-grid">
          <MetricCard
            id="metric-cpu"
            label={t('overview.metric.cpu')}
            view={metricView(system.cpu, cpu.data)}
            points={cpu.data?.points}
          />
          <MetricCard
            id="metric-memory"
            label={t('overview.metric.memory')}
            view={metricView(system.memory, memory.data)}
            points={memory.data?.points}
          />
          <MetricCard
            id="metric-disk"
            label={t('overview.metric.disk')}
            view={metricView(system.disk, disk.data)}
            points={disk.data?.points}
          />
        </div>
      </section>

      <div className="dwp-ov-grid dwp-ov-grid-wide">
        <section className="dwp-exec-panel" aria-labelledby="exec-heading">
          <Typography.Title level={2} id="exec-heading" className="dwp-exec-heading">
            {t('overview.exec.title')}
          </Typography.Title>
          <dl className="dwp-ov-stats">
            <Stat label={t('overview.exec.running')} value={data.executions.running} />
            <Stat label={t('overview.exec.queued')} value={data.executions.queued} />
            <Stat
              label={t('overview.exec.recent')}
              value={data.executions.recentFailed}
              hint={t('overview.exec.recentHint', { n: failedWindow })}
            />
          </dl>
          {data.executions.recentFailures.length === 0 ? (
            <Typography.Text type="secondary">
              {t('overview.exec.noFailures', { n: failedWindow })}
            </Typography.Text>
          ) : (
            <ul className="dwp-exec-list" aria-label={t('overview.exec.failuresList')}>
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
            {t('overview.exec.openList')}
          </AppLink>
        </section>

        <section className="dwp-exec-panel" aria-labelledby="proc-heading">
          <Typography.Title level={2} id="proc-heading" className="dwp-exec-heading">
            {t('overview.proc.title')}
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
            {t('overview.proc.open')}
          </AppLink>
        </section>

        <section className="dwp-exec-panel" aria-labelledby="ports-heading">
          <Typography.Title level={2} id="ports-heading" className="dwp-exec-heading">
            {t('overview.ports.title')}
          </Typography.Title>
          <dl className="dwp-ov-stats">
            {(
              [
                [t('overview.ports.listening'), data.ports.listening],
                [t('overview.ports.conflicts'), data.ports.conflicts.length],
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
            <ul className="dwp-exec-list" aria-label={t('overview.ports.conflictList')}>
              {data.ports.conflicts.map((conflict) => (
                <li key={conflict.port} className="dwp-exec-row">
                  <div className="dwp-exec-row-main">
                    <strong>{t('overview.ports.port', { port: conflict.port })}</strong>
                    <span className="dwp-exec-row-meta">
                      {conflict.owner
                        ? t('overview.ports.owner', {
                            kind: conflict.owner.managed
                              ? ownerKindLabels.managed
                              : ownerKindLabels.unmanaged,
                            command: conflict.owner.command,
                            pid: conflict.owner.pid,
                          })
                        : t('overview.ports.ownerUnknown')}
                    </span>
                    <span className="dwp-exec-row-meta">
                      {t('overview.ports.projectsNeed', {
                        names:
                          conflict.projectIds.map((id) => projectName(id) ?? id).join(', ') || '—',
                      })}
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
            {t('overview.ports.open')}
          </AppLink>
        </section>

        <section className="dwp-exec-panel" aria-labelledby="ws-heading">
          <Typography.Title level={2} id="ws-heading" className="dwp-exec-heading">
            {t('overview.ws.title')}
          </Typography.Title>
          <dl className="dwp-ov-stats">
            <Stat label={t('overview.ws.total')} value={data.workspaces.total} />
            <Stat label={t('overview.ws.active')} value={data.workspaces.active} />
            <Stat
              label={t('overview.ws.projects')}
              value={data.projects.total}
              hint={t('overview.ws.archived', { n: data.projects.archived })}
            />
          </dl>
          {data.workspaces.items.length === 0 ? (
            <Typography.Text type="secondary">{t('overview.ws.none')}</Typography.Text>
          ) : (
            <ul className="dwp-exec-list" aria-label={t('overview.ws.list')}>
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
                      {t('overview.ws.members', {
                        active: workspace.activeMembers,
                        total: workspace.members,
                      })}
                      {workspace.lastRunStatus
                        ? t('overview.ws.lastRun', { status: workspace.lastRunStatus })
                        : ''}
                    </span>
                  </div>
                  <span className="dwp-exec-row-meta">
                    {t(`overview.ws.state.${workspace.state}`)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
