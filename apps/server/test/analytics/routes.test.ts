import type {
  DashboardSummaryDto,
  ExecutionSummaryDto,
  MetricsSeriesDto,
  NotificationListDto,
  SampleResultDto,
  SystemSummaryDto,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';
import { expectApiError, waitUntil } from '../helpers/orchestration';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const base = '/api/v1/analytics';

describe('analytics API routes', () => {
  let fixture: ApiFixture;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    await fixture.close();
  });

  async function runToEnd(actionId: string): Promise<string> {
    const started = await api('POST', `/api/v1/actions/${actionId}/run`);
    expect(started.statusCode).toBe(202);
    const id = started.json().data.id as string;
    await fixture.waitForTerminal(id);
    return id;
  }

  /** A script that prints on stdout, warns on stderr, then fails with a real error line. */
  const FAILING_SCRIPT =
    "console.log('starting'); console.error('warning: deprecated option');" +
    " console.error('Error: database connection refused'); process.exit(3);";

  describe('dashboard', () => {
    it('summarises the real state: projects, failures, alerts and unread count', async () => {
      const okAction = await fixture.createAction('fine', "console.log('ok')");
      const badAction = await fixture.createAction('broken', FAILING_SCRIPT);
      await runToEnd(okAction);
      const failedId = await runToEnd(badAction);

      const response = await api('GET', `${base}/dashboard?recentMinutes=30`);
      expect(response.statusCode, response.body).toBe(200);
      const dashboard = response.json().data as DashboardSummaryDto;
      expect(dashboard.projects.total).toBe(1);
      expect(dashboard.executions.running).toBe(0);
      expect(dashboard.executions.recentFailed).toBe(1);
      expect(dashboard.executions.recentWindowMs).toBe(30 * 60_000);
      expect(dashboard.executions.recentFailures).toHaveLength(1);
      expect(dashboard.executions.recentFailures[0]).toMatchObject({
        id: failedId,
        actionName: 'broken',
        state: 'failed',
        exitCode: 3,
      });
      expect(dashboard.alerts.some((alert) => alert.executionId === failedId)).toBe(true);
      expect(dashboard.notifications.unread).toBeGreaterThanOrEqual(1);
      // Every metric is either a real number or an explicit "unavailable" with a reason.
      for (const reading of [
        dashboard.system.cpu,
        dashboard.system.memory,
        dashboard.system.disk,
      ]) {
        if (reading.available) {
          expect(Number.isFinite(reading.value)).toBe(true);
        } else {
          expect(reading.reason.length).toBeGreaterThan(0);
        }
      }
    });

    it('rejects an out-of-range window', async () => {
      expectApiError(
        await api('GET', `${base}/dashboard?recentMinutes=0`),
        400,
        'VALIDATION_FAILED',
      );
    });
  });

  describe('system and project summaries', () => {
    it('reads the system summary with platform and uptime', async () => {
      const response = await api('GET', `${base}/system`);
      expect(response.statusCode).toBe(200);
      const system = response.json().data as SystemSummaryDto;
      expect(system.platform).toBe(process.platform);
      expect(system.uptimeSeconds).toBeGreaterThan(0);
    });

    it('summarises one project and 404s an unknown one', async () => {
      const action = await fixture.createAction('broken', FAILING_SCRIPT);
      await runToEnd(action);
      const response = await api('GET', `${base}/projects/${fixture.projectId}`);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().data).toMatchObject({
        projectId: fixture.projectId,
        executions: { running: 0, recentFailed: 1 },
      });
      expectApiError(
        await api('GET', `${base}/projects/nope`),
        404,
        'NOT_FOUND',
        'PROJECT_NOT_FOUND',
      );
    });
  });

  describe('execution summary and the notification of a failure (SC-004)', () => {
    it('points the first error at the right stderr line and creates one notification', async () => {
      const actionId = await fixture.createAction('broken', FAILING_SCRIPT);
      const executionId = await runToEnd(actionId);

      const summary = (await api('GET', `${base}/executions/${executionId}`)).json()
        .data as ExecutionSummaryDto;
      expect(summary).toMatchObject({ id: executionId, state: 'failed', exitCode: 3 });
      expect(summary.firstError).toMatchObject({ executionId, stream: 'stderr' });
      expect(summary.firstError?.text.trimEnd()).toBe('Error: database connection refused');

      // The seq of the first error is the line to jump to in the execution output.
      const output = (await api('GET', `/api/v1/executions/${executionId}/output`)).json().data as {
        entries: { seq: number; stream: string; text: string }[];
      };
      const line = output.entries.find((entry) => entry.seq === summary.firstError?.seq);
      expect(line?.text).toContain('database connection refused');

      const list = (await api('GET', '/api/v1/notifications')).json().data as NotificationListDto;
      const failures = list.items.filter((item) => item.executionId === executionId);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toMatchObject({
        type: 'execution.failed',
        severity: 'error',
        projectId: fixture.projectId,
        deliveredVia: 'in-app',
        read: false,
      });
    });

    it('has no first error for a successful execution and 404s an unknown one', async () => {
      const actionId = await fixture.createAction('fine', "console.log('ok')");
      const executionId = await runToEnd(actionId);
      const summary = (await api('GET', `${base}/executions/${executionId}`)).json()
        .data as ExecutionSummaryDto;
      expect(summary.state).toBe('succeeded');
      expect(summary.firstError).toBeNull();
      expectApiError(
        await api('GET', `${base}/executions/nope`),
        404,
        'NOT_FOUND',
        'EXECUTION_NOT_FOUND',
      );
    });
  });

  describe('metrics', () => {
    it('stores what could be read, and reports what could not', async () => {
      const before = Date.now();
      const response = await api('POST', `${base}/metrics/sample`);
      expect(response.statusCode, response.body).toBe(200);
      const sample = response.json().data as SampleResultDto;
      expect(sample.ts).toBeGreaterThanOrEqual(before);
      const kinds = sample.unavailable.map((entry) => entry.kind);
      for (const entry of sample.unavailable) expect(entry.reason.length).toBeGreaterThan(0);
      // Eight kinds exist: whatever is not listed as unavailable was stored.
      expect(sample.stored + kinds.length).toBe(8);
      expect(sample.stored).toBeGreaterThan(0);

      const series = (await api('GET', `${base}/metrics/series?kind=executions.running`)).json()
        .data as MetricsSeriesDto;
      expect(series.kind).toBe('executions.running');
      expect(series.points).toHaveLength(1);
      expect(series.points[0]?.value).toBe(0);
      expect(series.latest?.ts).toBe(sample.ts);
      expect(series.downsampled).toBe(false);
    });

    it('filters by time range and downsamples to maxPoints', async () => {
      for (let index = 0; index < 4; index += 1) {
        await api('POST', `${base}/metrics/sample`);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      const all = (await api('GET', `${base}/metrics/series?kind=executions.queued`)).json()
        .data as MetricsSeriesDto;
      expect(all.samples).toBe(4);
      const small = (
        await api('GET', `${base}/metrics/series?kind=executions.queued&maxPoints=2`)
      ).json().data as MetricsSeriesDto;
      expect(small.points.length).toBeLessThanOrEqual(2);
      expect(small.downsampled).toBe(true);
      const future = (
        await api(
          'GET',
          `${base}/metrics/series?kind=executions.queued&from=${Date.now() + 60_000}`,
        )
      ).json().data as MetricsSeriesDto;
      expect(future.points).toEqual([]);
      expect(future.latest).not.toBeNull();
    });

    it('samples periodically when an interval is configured, and stops when the server closes', async () => {
      await fixture.close();
      fixture = await createApiFixture({ metricsIntervalMs: 1000 });
      const series = async () =>
        (await api('GET', `${base}/metrics/series?kind=executions.running`)).json()
          .data as MetricsSeriesDto;
      // One reading right at startup, then one per interval.
      await waitUntil(async () => (await series()).samples >= 2, 10_000, 'two periodic samples');
      expect(fixture.server.projectsRuntime.monitoring.running).toBe(true);
      await fixture.server.close();
      expect(fixture.server.projectsRuntime.monitoring.running).toBe(false);
    });

    it('rejects an unknown metric kind and a bad range', async () => {
      expectApiError(
        await api('GET', `${base}/metrics/series?kind=bogus`),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('GET', `${base}/metrics/series?kind=executions.running&maxPoints=5000`),
        400,
        'VALIDATION_FAILED',
      );
    });
  });
});
