import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PortListDto, ProcessDto, ProcessListDto } from '@dwp/contracts';
import { ExecutionScheduler } from '@dwp/core';
import { NodeProcessDriver } from '@dwp/host';
import {
  EventsRepository,
  ExecutionsRepository,
  MetricsRepository,
  NotificationPreferencesRepository,
  openDatabase,
  ProjectsRepository,
  WorkspacesRepository,
  type ExecutionRecord,
} from '@dwp/storage';
import { ExecutionRunner } from '../../src/executions/execution-runner';
import { LogStore } from '../../src/executions/log-store';
import { ExecutionService } from '../../src/executions/service';
import {
  MonitoringError,
  MonitoringService,
  type MonitoringServiceDeps,
} from '../../src/monitoring/service';
import type { ProbeReading, SystemProbe } from '../../src/monitoring/system-probe';
import { NotificationsService } from '../../src/notifications/service';
import { WorkspacesService } from '../../src/workspaces/service';

async function waitFor<T>(read: () => T | undefined | false, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function processDto(overrides: Partial<ProcessDto>): ProcessDto {
  return {
    pid: 100,
    ppid: 1,
    startTicks: 1,
    startedAt: 0,
    name: 'node',
    command: 'node',
    args: [],
    user: null,
    status: 'managed',
    managed: true,
    executionId: null,
    projectId: null,
    actionId: null,
    rootPid: null,
    depth: 0,
    kernelState: 'S',
    cpuTimeMs: null,
    rssBytes: null,
    threads: null,
    lostReason: null,
    protected: false,
    ...overrides,
  };
}

describe('MonitoringService', () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let events: EventsRepository;
  let metrics: MetricsRepository;
  let executions: ExecutionService;
  let notifications: NotificationsService;
  let workspaces: WorkspacesService;
  let projectId: string;
  let clock: number;
  let probe: { cpu: ProbeReading; memory: ProbeReading; disk: ProbeReading };
  let processList: ProcessListDto | Error;
  let portList: PortListDto | Error;
  let service: MonitoringService;

  const system: SystemProbe = {
    cpuPercent: async () => probe.cpu,
    memoryPercent: async () => probe.memory,
    diskPercent: async () => probe.disk,
  };

  function build(overrides: Partial<MonitoringServiceDeps> = {}) {
    return new MonitoringService({
      projects,
      executions,
      processes: {
        list: async () => {
          if (processList instanceof Error) throw processList;
          return processList;
        },
      },
      ports: {
        list: async () => {
          if (portList instanceof Error) throw portList;
          return portList;
        },
      },
      workspaces,
      events,
      metrics,
      firstError: (id) => notifications.firstErrorLocation(id),
      system,
      now: () => clock,
      ...overrides,
    });
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-monitoring-'));
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    events = new EventsRepository(database);
    metrics = new MetricsRepository(database);
    clock = Date.now();
    probe = {
      cpu: { ok: true, value: 12.5 },
      memory: { ok: true, value: 40 },
      disk: { ok: true, value: 55 },
    };
    processList = { processes: [], truncated: false };
    portList = { listeners: [], unreadableProcesses: 0 };
    projectId = projects.createProject({ name: 'Demo', path: directory }).id;
    executions = new ExecutionService({
      projects,
      executions: new ExecutionsRepository(database),
      runner: new ExecutionRunner(new NodeProcessDriver(), {
        gracePeriodMs: 100,
        batchIntervalMs: 10,
      }),
      logStore: new LogStore(join(directory, 'logs')),
      scheduler: new ExecutionScheduler({ maxConcurrent: 4 }),
      environment: () => ({ PATH: process.env.PATH ?? '' }),
      publish: (event) => notifications.handleExecutionEvent(event),
    });
    notifications = new NotificationsService({
      events,
      preferences: new NotificationPreferencesRepository(database),
      readOutput: async (id) => executions.readOutput(id),
    });
    workspaces = new WorkspacesService({
      repository: new WorkspacesRepository(database),
      projects,
      executions,
    });
    service = build();
  });

  afterEach(async () => {
    service.stop();
    vi.useRealTimers();
    await executions.close();
    await workspaces.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  const action = (name: string, script: string) =>
    projects.createAction({
      projectId,
      category: 'run',
      name,
      executable: process.execPath,
      args: ['-e', script],
      workingDirectory: directory,
    });

  const finished = (id: string): ExecutionRecord | undefined => {
    const record = executions.get(id);
    return record && ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(record.state)
      ? record
      : undefined;
  };

  async function runToEnd(name: string, script: string) {
    const started = executions.startAction(action(name, script).id);
    return waitFor(() => finished(started.id));
  }

  describe('dashboard', () => {
    it('summarises an empty portal with real system readings', async () => {
      const dashboard = await service.dashboard();
      expect(dashboard).toMatchObject({
        generatedAt: clock,
        system: {
          cpu: { available: true, value: 12.5 },
          memory: { available: true, value: 40 },
          disk: { available: true, value: 55 },
        },
        projects: { total: 1, archived: 0 },
        executions: { running: 0, queued: 0, recentFailed: 0, recentFailures: [] },
        processes: { status: 'live', managed: 0, orphan: 0, lost: 0 },
        ports: { status: 'live', listening: 0, conflicts: [] },
        workspaces: { total: 0, active: 0, items: [] },
        notifications: { unread: 0 },
        alerts: [],
      });
    });

    it('lists a failed execution as an alert that points at the execution, and counts running ones', async () => {
      const failed = await runToEnd('Build', "console.error('Error: boom'); process.exit(1)");
      const running = executions.startAction(action('Serve', 'setInterval(()=>{},1000)').id);
      await waitFor(() => executions.get(running.id)?.state === 'running');
      const ok = await runToEnd('Fine', 'process.exit(0)');
      expect(ok.state).toBe('succeeded');

      const dashboard = await service.dashboard();
      expect(dashboard.executions).toMatchObject({ running: 1, queued: 0, recentFailed: 1 });
      expect(dashboard.executions.recentFailures[0]).toMatchObject({
        id: failed.id,
        actionName: 'Build',
        exitCode: 1,
      });
      expect(dashboard.alerts).toEqual([
        expect.objectContaining({
          id: `execution:${failed.id}`,
          kind: 'execution_failed',
          severity: 'error',
          title: 'Build failed',
          titleKey: 'execution_failed',
          detailKey: 'execution_exit_code',
          params: { action: 'Build', code: 1 },
          projectId,
          executionId: failed.id,
        }),
      ]);
      expect(dashboard.notifications.unread).toBe(1); // the failure became one unread notification
      await executions.cancel(running.id);
    });

    it('stops counting a failure outside the recent window', async () => {
      await runToEnd('Old', 'process.exit(1)');
      clock += 2 * 60 * 60_000;
      expect((await service.dashboard()).executions.recentFailed).toBe(0);
      expect((await service.dashboard({ recentMinutes: 24 * 60 })).executions.recentFailed).toBe(1);
    });

    it('counts managed, orphan and lost processes from the inventory', async () => {
      processList = {
        truncated: false,
        processes: [
          processDto({ pid: 1, status: 'managed' }),
          processDto({ pid: 2, status: 'managed' }),
          processDto({ pid: 3, status: 'orphan' }),
          processDto({ pid: 4, status: 'lost', ppid: null }),
        ],
      };
      const dashboard = await service.dashboard();
      expect(dashboard.processes).toMatchObject({ status: 'live', managed: 2, orphan: 1, lost: 1 });
      expect(dashboard.alerts).toContainEqual(
        expect.objectContaining({
          id: 'process-orphans',
          kind: 'process_orphan',
          severity: 'warning',
          titleKey: 'process_orphans',
          params: { count: 1 },
        }),
      );
    });

    it('flags a bound port held by a stranger, but not one held by the project itself', async () => {
      const binding = (port: number) => ({
        id: `b${port}`,
        projectId,
        actionId: null,
        port,
        label: '',
        createdAt: 0,
        updatedAt: 0,
      });
      const owner = (managed: boolean, owned: string | null) => ({
        pid: managed ? 11 : 22,
        command: managed ? 'node' : 'python',
        args: [],
        startTicks: 1,
        user: null,
        status: managed ? ('managed' as const) : ('unmanaged' as const),
        managed,
        executionId: null,
        projectId: owned,
        actionId: null,
      });
      portList = {
        unreadableProcesses: 0,
        listeners: [
          {
            port: 3000,
            address: '0.0.0.0',
            family: 'tcp4',
            pid: 11,
            owner: owner(true, projectId),
            bindings: [binding(3000)],
          },
          {
            port: 8080,
            address: '0.0.0.0',
            family: 'tcp4',
            pid: 22,
            owner: owner(false, null),
            bindings: [binding(8080)],
          },
          { port: 9999, address: '0.0.0.0', family: 'tcp4', pid: 33, owner: null, bindings: [] },
        ],
      };
      const ports = await service.portSummary();
      expect(ports.listening).toBe(3);
      expect(ports.conflicts).toEqual([
        {
          port: 8080,
          projectIds: [projectId],
          owner: { pid: 22, command: 'python', managed: false },
        },
      ]);
      const dashboard = await service.dashboard();
      expect(dashboard.alerts).toContainEqual(
        expect.objectContaining({
          id: 'port:8080',
          kind: 'port_conflict',
          projectId,
          titleKey: 'port_in_use',
          detailKey: 'port_owner',
          params: { port: 8080, command: 'python', pid: 22 },
        }),
      );
    });

    it('raises threshold alerts only for readings at or above the limit', async () => {
      probe.disk = { ok: true, value: 93 };
      probe.memory = { ok: true, value: 89.9 };
      const dashboard = await service.dashboard();
      expect(dashboard.alerts.map((alert) => alert.id)).toEqual(['threshold:disk']);
      expect(dashboard.alerts[0]).toMatchObject({
        titleKey: 'threshold_disk',
        detailKey: 'threshold_limit',
        params: { value: 93, limit: 90 },
      });
      const strict = build({ thresholds: { memoryPercent: 85, diskPercent: 99 } });
      expect((await strict.dashboard()).alerts.map((alert) => alert.id)).toEqual([
        'threshold:memory',
      ]);
    });

    it('says a metric is unavailable instead of inventing a number', async () => {
      probe.cpu = { ok: false, reason: 'CPU use could not be read: EACCES' };
      const { system: summary, alerts } = await service.dashboard();
      expect(summary.cpu).toEqual({
        available: false,
        reason: 'CPU use could not be read: EACCES',
      });
      expect(summary.memory).toMatchObject({ available: true });
      expect(alerts).toEqual([]);
    });

    it('identifies stale process/port data as last-known, and reports unavailable when never read', async () => {
      processList = new Error('boom: /proc unreadable');
      portList = new Error('boom: sockets unreadable');
      const first = await service.dashboard();
      expect(first.processes).toMatchObject({
        status: 'unavailable',
        asOf: null,
        reason: 'boom: /proc unreadable',
        managed: 0,
      });
      expect(first.ports).toMatchObject({ status: 'unavailable', asOf: null, listening: 0 });

      processList = {
        processes: [processDto({ pid: 1 }), processDto({ pid: 2 })],
        truncated: false,
      };
      const readAt = clock;
      expect((await service.dashboard()).processes).toMatchObject({
        status: 'live',
        managed: 2,
        asOf: readAt,
      });

      clock += 5000;
      processList = new Error('inspector crashed');
      const stale = await service.dashboard();
      expect(stale.processes).toMatchObject({
        status: 'last-known',
        asOf: readAt,
        reason: 'inspector crashed',
        managed: 2,
      });
    });

    it('summarises workspaces from their live member state', async () => {
      const action1 = action('Serve', 'setInterval(()=>{},1000)');
      const workspace = workspaces.createWorkspace({ name: 'Stack' });
      workspaces.addMember(workspace.id, { projectId, actionId: action1.id });
      workspaces.createWorkspace({ name: 'Empty' });
      expect((await service.dashboard()).workspaces).toMatchObject({
        total: 2,
        active: 0,
        items: [
          { name: 'Empty', state: 'idle', members: 0, lastRunStatus: null },
          { name: 'Stack', state: 'idle', members: 1, activeMembers: 0 },
        ],
      });
      const started = executions.startAction(action1.id);
      await waitFor(() => executions.get(started.id)?.state === 'running');
      const dashboard = await service.dashboard();
      expect(dashboard.workspaces.active).toBe(1);
      expect(dashboard.workspaces.items.find((item) => item.name === 'Stack')).toMatchObject({
        state: 'running',
        activeMembers: 1,
      });
      await executions.cancel(started.id);
    });
  });

  describe('project and execution summaries', () => {
    it('summarises one project and rejects an unknown one', async () => {
      const failed = await runToEnd('Test', 'process.exit(4)');
      processList = {
        truncated: false,
        processes: [
          processDto({ pid: 1, projectId }),
          processDto({ pid: 2, projectId: 'other' }),
          processDto({ pid: 3, projectId, status: 'lost', ppid: null }),
        ],
      };
      const summary = await service.projectSummary(projectId);
      expect(summary).toMatchObject({
        projectId,
        name: 'Demo',
        executions: {
          running: 0,
          queued: 0,
          recentFailed: 1,
          last: { id: failed.id, state: 'failed' },
        },
        processes: { status: 'live', count: 1 },
        notifications: { unread: 1 },
      });
      await expect(service.projectSummary('nope')).rejects.toBeInstanceOf(MonitoringError);
      await expect(service.projectSummary('nope')).rejects.toMatchObject({
        code: 'PROJECT_NOT_FOUND',
      });
    });

    it('gives a failed execution its first error line, and none for a successful one', async () => {
      const failed = await runToEnd(
        'Build',
        "console.log('go'); console.error('Error: nope'); process.exit(1)",
      );
      const ok = await runToEnd('Fine', "console.error('noisy but fine')");
      const summary = await service.executionSummary(failed.id);
      expect(summary).toMatchObject({
        id: failed.id,
        actionName: 'Build',
        state: 'failed',
        firstError: {
          executionId: failed.id,
          stream: 'stderr',
          text: expect.stringContaining('Error: nope'),
        },
      });
      expect((await service.executionSummary(ok.id)).firstError).toBeNull();
      await expect(service.executionSummary('missing')).rejects.toMatchObject({
        code: 'EXECUTION_NOT_FOUND',
      });
    });
  });

  describe('metrics', () => {
    it('stores one sample per readable metric and reports the ones it cannot read', async () => {
      probe.cpu = { ok: false, reason: 'no cpu' };
      processList = new Error('no /proc');
      const result = await service.sample();
      expect(result.ts).toBe(clock);
      expect(result.unavailable.map((entry) => entry.kind).sort()).toEqual([
        'processes.managed',
        'processes.orphan',
        'system.cpu_percent',
      ]);
      expect(result.unavailable.find((entry) => entry.kind === 'system.cpu_percent')?.reason).toBe(
        'no cpu',
      );
      expect(metrics.kinds().sort()).toEqual([
        'executions.queued',
        'executions.running',
        'ports.listening',
        'system.disk_percent',
        'system.memory_percent',
      ]);
      expect(metrics.latest('system.cpu_percent')).toBeNull();
      expect(result.stored).toBe(5);
    });

    it('does not store stale process counts under a new timestamp', async () => {
      processList = { processes: [processDto({ pid: 1 })], truncated: false };
      await service.sample();
      expect(metrics.latest('processes.managed')?.value).toBe(1);
      clock += 1000;
      processList = new Error('gone');
      const result = await service.sample();
      expect(result.unavailable.map((entry) => entry.kind)).toContain('processes.managed');
      expect(metrics.latest('processes.managed')).toEqual({ ts: clock - 1000, value: 1 });
    });

    it('queries a bounded series with its latest sample', async () => {
      for (let index = 0; index < 30; index += 1) {
        clock += 1000;
        probe.cpu = { ok: true, value: index };
        await service.sample();
      }
      const raw = service.series({ kind: 'system.cpu_percent', maxPoints: 120 });
      expect(raw).toMatchObject({ kind: 'system.cpu_percent', downsampled: false, samples: 30 });
      expect(raw.points).toHaveLength(30);
      const bounded = service.series({ kind: 'system.cpu_percent', maxPoints: 10 });
      expect(bounded.downsampled).toBe(true);
      expect(bounded.points.length).toBeLessThanOrEqual(10);
      expect(bounded.latest).toEqual({ ts: clock, value: 29 });
      expect(
        service.series({ kind: 'system.cpu_percent', from: clock - 2000, maxPoints: 120 }).points,
      ).toHaveLength(3);
      const orphans = service.series({ kind: 'processes.orphan', maxPoints: 5 });
      expect(orphans).toMatchObject({ samples: 30, downsampled: true });
      expect(orphans.points.length).toBeLessThanOrEqual(5);
      expect(orphans.points.every((point) => point.value === 0)).toBe(true);
      expect(
        service.series({ kind: 'system.cpu_percent', from: clock + 1, maxPoints: 5 }).points,
      ).toEqual([]);
    });

    it('deletes samples past the age and count limits on every sample', async () => {
      const day = 86_400_000;
      const limited = build({ retentionMaxAgeMs: 2 * day, retentionMaxSamples: 12 });
      for (let index = 0; index < 4; index += 1) {
        clock += day;
        await limited.sample();
      }
      // 8 metrics per sample: samples older than 2 days are gone, then at most 12 rows remain
      expect(metrics.count()).toBeLessThanOrEqual(12);
      expect(metrics.latest('system.cpu_percent')?.ts).toBe(clock);
      const oldest = metrics.series({ kind: 'system.cpu_percent' }).points[0];
      expect(oldest!.ts).toBeGreaterThanOrEqual(clock - 2 * day);
    });

    it('shares one run between concurrent samples', async () => {
      const spy = vi.spyOn(system, 'cpuPercent');
      const [first, second] = await Promise.all([service.sample(), service.sample()]);
      expect(first).toBe(second);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    it('samples periodically until stopped', async () => {
      vi.useFakeTimers();
      expect(service.running).toBe(false);
      service.start(1000, { immediate: false });
      service.start(1000); // idempotent: no second timer
      expect(service.running).toBe(true);
      expect(metrics.count()).toBe(0);
      await vi.advanceTimersByTimeAsync(3100);
      const samples = metrics.series({ kind: 'executions.queued' }).samples;
      expect(samples).toBe(3);
      service.stop();
      expect(service.running).toBe(false);
      await vi.advanceTimersByTimeAsync(5000);
      expect(metrics.series({ kind: 'executions.queued' }).samples).toBe(3);
    });

    it('rejects a sampling interval that is too short and reports sampler failures', async () => {
      expect(() => service.start(10)).toThrow(RangeError);
      vi.useFakeTimers();
      const onError = vi.fn();
      const failing = build({
        onError,
        metrics: {
          insertMany: () => {
            throw new Error('disk full');
          },
          prune: () => 0,
        } as unknown as MetricsRepository,
      });
      failing.start(1000, { immediate: false });
      await vi.advanceTimersByTimeAsync(1100);
      failing.stop();
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'disk full' }));
    });
  });
});
