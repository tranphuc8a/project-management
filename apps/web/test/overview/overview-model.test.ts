import { describe, expect, it } from 'vitest';
import type { AlertDto, DashboardSummaryDto } from '@dwp/contracts';
import {
  alertExecutionIds,
  alertLink,
  describeSeries,
  describeSource,
  formatPercent,
  formatUptime,
  describeNoConflicts,
  metricView,
  sourceStat,
  normalizeDashboard,
  sortAlerts,
  sparkline,
} from '../../src/screens/overview/overview-model';

const alert = (overrides: Partial<AlertDto> & { id: string }): AlertDto => ({
  kind: 'execution_failed',
  severity: 'error',
  title: 't',
  detail: 'd',
  projectId: null,
  executionId: null,
  at: null,
  ...overrides,
});

describe('metricView', () => {
  it('shows the live reading', () => {
    expect(metricView({ available: true, value: 40, ts: 5 }, null)).toEqual({
      status: 'live',
      value: 40,
      asOf: 5,
      reason: null,
    });
  });

  it('falls back to the last stored sample, labelled with its time and the reason', () => {
    const view = metricView(
      { available: false, reason: 'sensor offline' },
      { latest: { ts: 9, value: 71 } },
    );
    expect(view).toEqual({ status: 'last-known', value: 71, asOf: 9, reason: 'sensor offline' });
  });

  it('never invents a number when nothing was ever read', () => {
    const view = metricView({ available: false, reason: 'unsupported platform' }, { latest: null });
    expect(view).toEqual({
      status: 'unavailable',
      value: null,
      asOf: null,
      reason: 'unsupported platform',
    });
    expect(metricView(undefined, undefined).value).toBeNull();
  });

  it('a live reading of 0 is a real value, not a missing one', () => {
    expect(metricView({ available: true, value: 0, ts: 1 }, null).value).toBe(0);
  });
});

describe('formatters', () => {
  it('formats percentages and uptime', () => {
    expect(formatPercent(34.56)).toBe('34.6%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(Number.NaN)).toBe('—');
    expect(formatUptime(93_600)).toBe('1 ngày 2 giờ');
    expect(formatUptime(3700)).toBe('1 giờ 1 phút');
    expect(formatUptime(90)).toBe('1 phút');
    expect(formatUptime(-1)).toBe('—');
  });
});

describe('sparkline', () => {
  const box = { width: 100, height: 20, padding: 0 };

  it('has no geometry without points', () => {
    expect(sparkline([], box)).toEqual({ path: '', area: '', last: null, count: 0 });
  });

  it('puts a single point in the middle and draws no area', () => {
    const geometry = sparkline([{ ts: 10, value: 50 }], box);
    expect(geometry.path).toBe('M50 10');
    expect(geometry.area).toBe('');
    expect(geometry.last).toEqual({ x: 50, y: 10 });
  });

  it('maps time to x and value to y (100 % at the top), sorted by time', () => {
    const geometry = sparkline(
      [
        { ts: 20, value: 0 },
        { ts: 0, value: 100 },
        { ts: 10, value: 50 },
      ],
      box,
    );
    expect(geometry.path).toBe('M0 0 L50 10 L100 20');
    expect(geometry.area.endsWith('L100 20 L0 20 Z')).toBe(true);
    expect(geometry.count).toBe(3);
  });

  it('clamps out-of-range samples and skips non-finite ones', () => {
    const geometry = sparkline(
      [
        { ts: 0, value: 250 },
        { ts: 5, value: Number.NaN },
        { ts: 10, value: -40 },
      ],
      box,
    );
    expect(geometry.count).toBe(2);
    expect(geometry.path).toBe('M0 0 L100 20');
  });

  it('keeps strokes inside the frame with padding', () => {
    const geometry = sparkline(
      [
        { ts: 0, value: 100 },
        { ts: 10, value: 0 },
      ],
      { width: 100, height: 20, padding: 2 },
    );
    expect(geometry.path).toBe('M2 2 L98 18');
  });
});

describe('describeSeries', () => {
  it('states the range, or that there are no samples', () => {
    expect(describeSeries('CPU', [])).toContain('chưa có mẫu');
    expect(
      describeSeries('CPU', [
        { ts: 1, value: 10 },
        { ts: 2, value: 30 },
      ]),
    ).toBe('CPU: 2 mẫu, thấp nhất 10%, cao nhất 30%.');
  });
});

describe('describeSource', () => {
  const time = (value: number) => `T${value}`;
  it('is honest about live, stale and missing sources', () => {
    expect(describeSource('live', 1, null, time)).toContain('trực tiếp');
    expect(describeSource('last-known', 7, 'timeout', time)).toBe(
      'Không đọc được lúc này (timeout); đang hiện giá trị của lần đọc T7.',
    );
    expect(describeSource('unavailable', null, 'denied', time)).toContain('chưa có lần đọc nào');
  });
});

describe('normalizeDashboard', () => {
  it('fills missing lists and counters without inventing data', () => {
    const partial = {
      generatedAt: 1,
      system: { platform: 'x', uptimeSeconds: 1 },
      projects: { total: 0, archived: 0 },
      executions: {},
      processes: {},
      ports: {},
      workspaces: {},
      notifications: {},
    } as unknown as DashboardSummaryDto;
    const normalized = normalizeDashboard(partial);
    expect(normalized.alerts).toEqual([]);
    expect(normalized.executions).toMatchObject({
      running: 0,
      queued: 0,
      recentFailed: 0,
      recentFailures: [],
    });
    expect(normalized.ports.conflicts).toEqual([]);
    expect(normalized.workspaces).toMatchObject({ total: 0, active: 0, items: [] });
    expect(normalized.notifications.unread).toBe(0);
  });
});

describe('alerts', () => {
  it('sorts errors first, newest first within a level, unknown times last', () => {
    const sorted = sortAlerts([
      alert({ id: 'w-old', severity: 'warning', at: 1 }),
      alert({ id: 'e-none', severity: 'error', at: null }),
      alert({ id: 'e-new', severity: 'error', at: 9 }),
      alert({ id: 'i', severity: 'info', at: 100 }),
      alert({ id: 'e-old', severity: 'error', at: 2 }),
    ]).map((item) => item.id);
    expect(sorted).toEqual(['e-new', 'e-old', 'e-none', 'w-old', 'i']);
  });

  it('collects each failed execution once, capped', () => {
    const alerts = [
      alert({ id: 'a', executionId: 'x1' }),
      alert({ id: 'b', executionId: 'x1' }),
      alert({ id: 'c', executionId: 'x2' }),
      alert({ id: 'd', kind: 'port_conflict', executionId: 'x3' }),
      alert({ id: 'e', executionId: null }),
      alert({ id: 'f', executionId: 'x4' }),
    ];
    expect(alertExecutionIds(alerts)).toEqual(['x1', 'x2', 'x4']);
    expect(alertExecutionIds(alerts, 2)).toEqual(['x1', 'x2']);
  });

  it('links a failed execution straight to its first error line (SC-004)', () => {
    const failed = alert({ id: 'a', executionId: 'exec-1' });
    expect(alertLink(failed, { seq: 7 })).toEqual({
      to: '/executions/exec-1?seq=7',
      label: 'Mở dòng lỗi đầu tiên (dòng #7)',
      direct: true,
    });
    expect(alertLink(failed, null)).toEqual({
      to: '/executions/exec-1',
      label: 'Mở execution lỗi',
      direct: false,
    });
    expect(alertLink(alert({ id: 'x', executionId: null }), { seq: 3 })).toBeNull();
  });

  it('other alert kinds open their screen, thresholds have no link', () => {
    expect(alertLink(alert({ id: 'p', kind: 'process_orphan' }), null)?.to).toBe('/processes');
    expect(alertLink(alert({ id: 'c', kind: 'port_conflict' }), null)?.to).toBe('/ports');
    expect(alertLink(alert({ id: 't', kind: 'threshold' }), null)).toBeNull();
  });
});

describe('sourceStat / describeNoConflicts', () => {
  const time = (value: number) => `T${value}`;

  it('an unavailable source shows no number, a last-known one shows its time', () => {
    expect(sourceStat('unavailable', 0, null, time)).toEqual({
      value: '—',
      hint: 'không xác định được',
    });
    expect(sourceStat('last-known', 3, 9, time)).toEqual({ value: 3, hint: 'lần đọc cuối T9' });
    expect(sourceStat('live', 0, 9, time)).toEqual({ value: 0, hint: null });
  });

  it('only a live read may say there are no conflicts', () => {
    expect(describeNoConflicts('live', 1, time)).toBe('Không có cổng xung đột.');
    expect(describeNoConflicts('last-known', 5, time)).toContain('chưa xác nhận được hiện tại');
    expect(describeNoConflicts('last-known', 5, time)).not.toContain('Không có cổng xung đột');
    const unknown = describeNoConflicts('unavailable', null, time);
    expect(unknown).toContain('Không xác định được');
    expect(unknown).not.toContain('Không có cổng xung đột');
  });
});
