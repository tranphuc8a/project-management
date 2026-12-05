import {
  formatPercent as formatPercentShared,
  formatUptime as formatUptimeShared,
  hasMessageKey,
  labelTable,
  translate,
  translateDynamic,
} from '../../i18n';
import type {
  AlertDto,
  DashboardSummaryDto,
  EventSeverityDto,
  MetricPointDto,
  MetricReadingDto,
  MetricsSeriesDto,
  SourceStatusDto,
} from '@dwp/contracts';
import { executionErrorPath } from '../executions/output-focus';

// Pure logic of the overview dashboard (docs/18): normalising what the server sent, honest metric
// states (never an invented number), SVG sparkline geometry and alert links.

/** How a metric is shown. `no-data`: the source never produced a value and gave no reason. */
export type MetricStatus = 'live' | 'last-known' | 'unavailable';

export type MetricView = {
  status: MetricStatus;
  /** Percent value to show; null when nothing real is known. */
  value: number | null;
  /** When the shown value was read (epoch ms), if known. */
  asOf: number | null;
  /** Why the live reading is missing (server wording), for `last-known` / `unavailable`. */
  reason: string | null;
};

/**
 * Live reading wins. Without one, the latest stored sample is shown as `last-known` (with its
 * time); without that too the metric is `unavailable`. No other value is ever substituted.
 */
export function metricView(
  reading: MetricReadingDto | undefined | null,
  series: Pick<MetricsSeriesDto, 'latest'> | undefined | null,
): MetricView {
  if (reading && reading.available) {
    return { status: 'live', value: reading.value, asOf: reading.ts, reason: null };
  }
  const reason = reading && !reading.available ? reading.reason : null;
  const latest = series?.latest ?? null;
  if (latest) {
    return { status: 'last-known', value: latest.value, asOf: latest.ts, reason };
  }
  return { status: 'unavailable', value: null, asOf: null, reason };
}

export const metricStatusLabels: Record<MetricStatus, string> = labelTable({
  live: 'overview.metric.status.live',
  'last-known': 'overview.metric.status.last-known',
  unavailable: 'overview.metric.status.unavailable',
});

export function formatPercent(value: number | null | undefined): string {
  return formatPercentShared(value);
}

export function formatUptime(seconds: number | null | undefined): string {
  return formatUptimeShared(seconds);
}

// --- Sparkline ------------------------------------------------------------------------------

export type SparklineGeometry = {
  /** SVG path of the polyline; empty when there are no points. */
  path: string;
  /** Closed path under the line (for a light fill); empty when fewer than 2 points. */
  area: string;
  /** Position of the newest point, for an end marker. */
  last: { x: number; y: number } | null;
  count: number;
};

export type SparklineOptions = {
  width: number;
  height: number;
  /** Inner padding so strokes and the end marker are not clipped. */
  padding?: number;
  min?: number;
  max?: number;
};

const fmt = (value: number): string => String(Math.round(value * 10) / 10);

/**
 * Polyline geometry for a metric series. X follows time (so gaps show as gaps); Y is the value on
 * `[min, max]` (default 0–100 %), clamped so a bad sample cannot leave the frame. One point
 * becomes a centred marker, no point an empty geometry.
 */
export function sparkline(
  points: readonly MetricPointDto[],
  options: SparklineOptions,
): SparklineGeometry {
  const { width, height } = options;
  const padding = options.padding ?? 2;
  const min = options.min ?? 0;
  const max = options.max ?? 100;
  const usable = points.filter(
    (point) => Number.isFinite(point.ts) && Number.isFinite(point.value),
  );
  if (usable.length === 0) return { path: '', area: '', last: null, count: 0 };

  const sorted = [...usable].sort((left, right) => left.ts - right.ts);
  const first = sorted[0] as MetricPointDto;
  const last = sorted[sorted.length - 1] as MetricPointDto;
  const innerWidth = Math.max(0, width - padding * 2);
  const innerHeight = Math.max(0, height - padding * 2);
  const span = last.ts - first.ts;
  const range = max - min || 1;
  const project = (point: MetricPointDto) => {
    const ratio = span === 0 ? 0.5 : (point.ts - first.ts) / span;
    const clamped = Math.min(max, Math.max(min, point.value));
    return {
      x: padding + ratio * innerWidth,
      y: padding + innerHeight - ((clamped - min) / range) * innerHeight,
    };
  };
  const projected = sorted.map(project);
  const end = projected[projected.length - 1] as { x: number; y: number };
  const path = projected
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${fmt(point.x)} ${fmt(point.y)}`)
    .join(' ');
  const baseline = fmt(padding + innerHeight);
  const area =
    projected.length < 2
      ? ''
      : `${path} L${fmt(end.x)} ${baseline} L${fmt((projected[0] as { x: number }).x)} ${baseline} Z`;
  return { path, area, last: end, count: projected.length };
}

/** Text alternative of a sparkline (the chart itself is decorative). */
export function describeSeries(
  label: string,
  points: readonly MetricPointDto[] | undefined | null,
): string {
  const usable = (points ?? []).filter((point) => Number.isFinite(point.value));
  if (usable.length === 0) return translate('overview.series.none', { label });
  const values = usable.map((point) => point.value);
  return translate('overview.series.range', {
    label,
    n: usable.length,
    min: formatPercent(Math.min(...values)),
    max: formatPercent(Math.max(...values)),
  });
}

// --- Source status --------------------------------------------------------------------------

export const sourceStatusLabels: Record<SourceStatusDto, string> = labelTable({
  live: 'overview.metric.status.live',
  'last-known': 'overview.metric.status.last-known',
  unavailable: 'overview.metric.status.unavailable',
});

/** ` (reason)` when the source gave one, otherwise nothing. */
export function reasonSuffix(reason: string | null | undefined): string {
  return reason ? translate('overview.metric.reasonParen', { reason }) : '';
}

/** One sentence on where a process/port figure comes from; honest about stale or missing data. */
export function describeSource(
  status: SourceStatusDto,
  asOf: number | null,
  reason: string | null,
  formatTime: (value: number) => string,
): string {
  if (status === 'live') return translate('overview.source.live');
  if (status === 'last-known') {
    return translate('overview.source.lastKnown', {
      reason: reasonSuffix(reason),
      when: asOf !== null ? formatTime(asOf) : translate('overview.source.lastKnownEarlier'),
    });
  }
  return translate('overview.source.unavailable', { reason: reasonSuffix(reason) });
}

export type SourceStat = { value: number | '—'; hint: string | null };

/**
 * A figure of a process/port source. `unavailable`: no number at all (a 0 would claim "none");
 * `last-known`: the number of the last read, with its time; `live`: the number.
 */
export function sourceStat(
  status: SourceStatusDto,
  value: number,
  asOf: number | null,
  formatTime: (value: number) => string,
): SourceStat {
  if (status === 'unavailable') return { value: '—', hint: translate('overview.stat.unknown') };
  if (status === 'last-known') {
    return {
      value,
      hint:
        asOf !== null
          ? translate('overview.stat.lastReadAt', { when: formatTime(asOf) })
          : translate('overview.stat.lastRead'),
    };
  }
  return { value, hint: null };
}

/** The sentence under an empty conflict list: never says "none" unless the source was read now. */
export function describeNoConflicts(
  status: SourceStatusDto,
  asOf: number | null,
  formatTime: (value: number) => string,
): string {
  if (status === 'live') return translate('overview.noConflicts.live');
  if (status === 'last-known') {
    return translate('overview.noConflicts.lastKnown', {
      when: asOf !== null ? ` (${formatTime(asOf)})` : '',
    });
  }
  return translate('overview.noConflicts.unavailable');
}

// --- Dashboard normalisation ----------------------------------------------------------------

/**
 * The server contract always sends the arrays, but the screen must not crash on a partial body:
 * missing lists become empty, counts default to 0 and nothing else is invented.
 */
export function normalizeDashboard(input: DashboardSummaryDto): DashboardSummaryDto {
  const data = input as Partial<DashboardSummaryDto> & DashboardSummaryDto;
  return {
    ...data,
    executions: {
      ...data.executions,
      running: data.executions?.running ?? 0,
      queued: data.executions?.queued ?? 0,
      recentFailed: data.executions?.recentFailed ?? 0,
      recentFailures: data.executions?.recentFailures ?? [],
    },
    ports: { ...data.ports, conflicts: data.ports?.conflicts ?? [] },
    workspaces: {
      ...data.workspaces,
      total: data.workspaces?.total ?? 0,
      active: data.workspaces?.active ?? 0,
      items: data.workspaces?.items ?? [],
    },
    notifications: { unread: data.notifications?.unread ?? 0 },
    alerts: data.alerts ?? [],
  };
}

const severityRank: Record<EventSeverityDto, number> = { error: 0, warning: 1, info: 2 };

/** Errors first, then warnings, then info; newest first inside a level (unknown times last). */
export function sortAlerts(alerts: readonly AlertDto[]): AlertDto[] {
  return [...alerts].sort((left, right) => {
    const bySeverity = severityRank[left.severity] - severityRank[right.severity];
    if (bySeverity !== 0) return bySeverity;
    return (right.at ?? -1) - (left.at ?? -1);
  });
}

/** Execution ids whose first error line the dashboard prefetches (so the link is one click). */
export function alertExecutionIds(alerts: readonly AlertDto[], max = 8): string[] {
  const ids: string[] = [];
  for (const alert of alerts) {
    if (alert.kind !== 'execution_failed' || !alert.executionId) continue;
    if (!ids.includes(alert.executionId)) ids.push(alert.executionId);
    if (ids.length >= max) break;
  }
  return ids;
}

export type AlertLink = { to: string; label: string; direct: boolean };

/**
 * Where an alert leads. A failed execution with a known first error opens on that output line
 * (`direct`); without one it opens the execution; other alert kinds open their screen.
 */
export function alertLink(
  alert: AlertDto,
  firstError: { seq: number } | null | undefined,
): AlertLink | null {
  switch (alert.kind) {
    case 'execution_failed': {
      if (!alert.executionId) return null;
      if (firstError && firstError.seq > 0) {
        return {
          to: executionErrorPath(alert.executionId, firstError),
          label: translate('overview.alert.openFirstError', { seq: firstError.seq }),
          direct: true,
        };
      }
      return {
        to: executionErrorPath(alert.executionId, null),
        label: translate('overview.alert.openExecution'),
        direct: false,
      };
    }
    case 'process_orphan':
      return { to: '/processes', label: translate('overview.alert.openProcesses'), direct: false };
    case 'port_conflict':
      return { to: '/ports', label: translate('overview.alert.openPorts'), direct: false };
    default:
      return null;
  }
}

/**
 * Text of an alert: translated from its stable code (`titleKey`/`detailKey`); an alert without a
 * code, or with one this client does not know, keeps the server's English text.
 */
export function alertTitle(alert: AlertDto): string {
  const key = alert.titleKey ? `alert.title.${alert.titleKey}` : null;
  if (key === null || !hasMessageKey(key)) return alert.title;
  return translateDynamic(key, alertParams(alert));
}

export function alertDetail(alert: AlertDto): string {
  const key = alert.detailKey ? `alert.detail.${alert.detailKey}` : null;
  if (key === null || !hasMessageKey(key)) return alert.detail;
  return translateDynamic(key, alertParams(alert));
}

function alertParams(alert: AlertDto): Record<string, string | number> {
  const params = alert.params ?? {};
  // `count` selects the plural variant of "N orphan processes".
  return typeof params.count === 'number' ? { ...params, n: params.count } : params;
}
