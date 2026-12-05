import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExecutionScheduler } from '@dwp/core';
import { NodeProcessDriver } from '@dwp/host';
import {
  EventsRepository,
  ExecutionsRepository,
  NotificationPreferencesRepository,
  openDatabase,
  ProjectsRepository,
  type ExecutionRecord,
  type WorkflowRunRecord,
} from '@dwp/storage';
import { ExecutionRunner } from '../../src/executions/execution-runner';
import { LogStore } from '../../src/executions/log-store';
import { ExecutionService, type ExecutionEvent } from '../../src/executions/service';
import { NotificationsService, type NotificationEvent } from '../../src/notifications/service';
import type { WorkspaceRun } from '../../src/workspaces/types';

async function waitFor<T>(read: () => T | undefined | false, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('NotificationsService', () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let events: EventsRepository;
  let preferences: NotificationPreferencesRepository;
  let executions: ExecutionService;
  let notifications: NotificationsService;
  let published: NotificationEvent[];
  let errors: unknown[];
  let projectId: string;
  let clock: number;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-notifications-'));
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    events = new EventsRepository(database);
    preferences = new NotificationPreferencesRepository(database);
    published = [];
    errors = [];
    clock = 1_000_000;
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
      publish: (event: ExecutionEvent) => notifications.handleExecutionEvent(event),
    });
    notifications = new NotificationsService({
      events,
      preferences,
      readOutput: async (id) => executions.readOutput(id),
      projectName: (id) => projects.getProject(id)?.name ?? null,
      publish: (event) => published.push(event),
      onError: (error) => errors.push(error),
      now: () => (clock += 1000),
    });
  });

  afterEach(async () => {
    await executions.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  function action(name: string, script: string, timeoutMs?: number) {
    return projects.createAction({
      projectId,
      category: 'run',
      name,
      executable: process.execPath,
      args: ['-e', script],
      workingDirectory: directory,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });
  }

  const finished = (id: string): ExecutionRecord | undefined => {
    const record = executions.get(id);
    return record && ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(record.state)
      ? record
      : undefined;
  };

  async function run(name: string, script: string, timeoutMs?: number) {
    const started = executions.startAction(action(name, script, timeoutMs).id);
    return waitFor(() => finished(started.id));
  }

  describe('executions', () => {
    it('turns a failed execution into an error notification that links to the first stderr error line', async () => {
      const script = [
        "console.log('compiling');",
        "console.error('warning: deprecated api');",
        "console.error('Error: module not found');",
        "console.error('    at somewhere');",
        'process.exit(2);',
      ].join('');
      const done = await run('Build', script);
      expect(done.state).toBe('failed');

      const list = notifications.listNotifications();
      expect(list.unread).toBe(1);
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({
        severity: 'error',
        type: 'execution.failed',
        title: 'Build failed',
        body: 'Demo: Exited with code 2.',
        projectId,
        executionId: done.id,
        notified: true,
        read: false,
        deliveredVia: 'in-app',
        data: { exitCode: 2, actionName: 'Build', state: 'failed' },
        titleKey: 'execution_failed',
        bodyKey: 'execution_exit_code',
        params: { action: 'Build', project: 'Demo', code: 2 },
      });
      // the wording codes are not part of the free-form `data`
      expect(list.items[0]?.data).not.toHaveProperty('i18n');
      expect(published.filter((event) => event.type === 'created')).toHaveLength(1);

      const location = await notifications.firstErrorLocation(done.id);
      expect(location).toMatchObject({
        executionId: done.id,
        stream: 'stderr',
        text: expect.stringContaining('Error: module not found'),
      });
      // the location is the real output line, so the UI can jump straight to it
      const output = await executions.readOutput(done.id);
      expect(output.entries.find((entry) => entry.seq === location?.seq)?.text).toContain(
        'Error: module not found',
      );
    });

    it('never copies log output into the event', async () => {
      const done = await run('Leak', "console.error('Error: token=s3cr3t-value'); process.exit(1)");
      const item = notifications.listEvents().items[0];
      expect(JSON.stringify(item)).not.toContain('s3cr3t-value');
      expect(item?.executionId).toBe(done.id);
    });

    it('reports a timed-out execution as an error', async () => {
      const done = await run('Hang', 'setInterval(()=>{},1000)', 300);
      expect(done.state).toBe('timed_out');
      expect(notifications.listNotifications().items[0]).toMatchObject({
        type: 'execution.timed_out',
        severity: 'error',
        title: 'Hang timed out',
        executionId: done.id,
        titleKey: 'execution_timed_out',
        bodyKey: 'execution_timeout_ms',
      });
    });

    it('creates nothing for succeeded or cancelled executions', async () => {
      await run('Fine', "console.log('ok')");
      const started = executions.startAction(action('Stop me', 'setInterval(()=>{},1000)').id);
      await waitFor(() => executions.get(started.id)?.state === 'running');
      await executions.cancel(started.id);
      await waitFor(() => finished(started.id));
      expect(events.count()).toBe(0);
    });

    it('does not report the same execution twice', async () => {
      const done = await run('Twice', "console.error('Error: x'); process.exit(1)");
      const before = events.count();
      notifications.handleExecutionEvent({ type: 'state', execution: done });
      notifications.handleExecutionEvent({ type: 'state', execution: done });
      expect(events.count()).toBe(before);
      expect(published.filter((event) => event.type === 'created')).toHaveLength(1);
      // a rerun is a new execution and is reported again
      const again = await run('Twice', "console.error('Error: x'); process.exit(1)");
      expect(again.id).not.toBe(done.id);
      expect(events.count()).toBe(before + 1);
    });

    it('answers null for an execution without output or that does not exist', async () => {
      const done = await run('Silent', 'process.exit(3)');
      expect(await notifications.firstErrorLocation(done.id)).toBeNull();
      expect(await notifications.firstErrorLocation('missing')).toBeNull();
    });
  });

  describe('preferences', () => {
    it('records the event but creates no notification when the project is muted', async () => {
      notifications.setPreference(projectId, { enabled: false });
      const done = await run('Muted', 'process.exit(1)');
      expect(notifications.listNotifications().items).toEqual([]);
      expect(notifications.unreadCount()).toBe(0);
      expect(published).toEqual([]);
      const history = notifications.listEvents().items;
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        executionId: done.id,
        notified: false,
        severity: 'error',
      });
    });

    it('applies the minimum severity and lets a project override the global preference', () => {
      notifications.setPreference(null, { minSeverity: 'error' });
      const warning = notifications.notify({
        severity: 'warning',
        type: 't',
        title: 'warn',
        projectId: 'a',
      });
      const error = notifications.notify({
        severity: 'error',
        type: 't',
        title: 'err',
        projectId: 'a',
      });
      expect(warning.notification).toBeNull();
      expect(error.notification).not.toBeNull();

      notifications.setPreference('b', { minSeverity: 'info' });
      expect(
        notifications.notify({ severity: 'info', type: 't', title: 'b-info', projectId: 'b' })
          .notification,
      ).not.toBeNull();
      expect(
        notifications.notify({ severity: 'info', type: 't', title: 'a-info', projectId: 'a' })
          .notification,
      ).toBeNull();

      notifications.clearPreference('b');
      expect(
        notifications.notify({ severity: 'warning', type: 't', title: 'b-warn', projectId: 'b' })
          .notification,
      ).toBeNull();
      expect(notifications.listEvents().items).toHaveLength(5);
      expect(notifications.listNotifications().items).toHaveLength(2);
    });
  });

  describe('reading', () => {
    it('lists, filters and pages the history, and tracks unread state', () => {
      for (let index = 0; index < 5; index += 1) {
        notifications.notify({
          severity: index % 2 === 0 ? 'error' : 'warning',
          type: 'custom',
          title: `n${index}`,
          projectId: index < 3 ? 'p1' : 'p2',
        });
      }
      const first = notifications.listNotifications({ limit: 2 });
      expect(first.items.map((item) => item.title)).toEqual(['n4', 'n3']);
      const second = notifications.listNotifications({ limit: 2, cursor: first.nextCursor ?? '' });
      expect(second.items.map((item) => item.title)).toEqual(['n2', 'n1']);
      expect(notifications.listNotifications({ severity: 'error' }).items).toHaveLength(3);
      expect(notifications.listNotifications({ projectId: 'p2' }).items).toHaveLength(2);
      expect(() => notifications.listEvents({ cursor: 'garbage' })).toThrow(
        expect.objectContaining({ code: 'INVALID_EVENT_CURSOR' }),
      );

      expect(notifications.unreadCount()).toBe(5);
      const target = first.items[0]!;
      expect(notifications.markRead([target.id])).toEqual({ changed: 1, unread: 4 });
      expect(notifications.markRead([target.id])).toEqual({ changed: 0, unread: 4 });
      expect(notifications.get(target.id)).toMatchObject({ read: true });
      expect(notifications.listNotifications({ unreadOnly: true }).items).toHaveLength(4);
      expect(notifications.markAllRead('p1')).toEqual({ changed: 3, unread: 1 });
      expect(notifications.markAllRead()).toEqual({ changed: 1, unread: 0 });
      expect(published.filter((event) => event.type === 'changed')).toHaveLength(3);
    });
  });

  describe('workspace and workflow events', () => {
    const workspaceRun = (status: WorkspaceRun['status'], id = 'run-1'): WorkspaceRun => ({
      id,
      workspaceId: 'ws-1',
      operation: 'start',
      status,
      startedAt: 1,
      finishedAt: status === 'in_progress' ? null : 2,
      scope: null,
      resumeOf: null,
      summary: {
        total: 1,
        waiting: 0,
        active: 0,
        succeeded: 0,
        failed: 1,
        tolerated: 0,
        blocked: 0,
        skipped: 0,
        stopped: 0,
      },
      failurePolicy: 'continue',
      maxConcurrency: null,
      graphRevision: 0,
      members: [
        {
          memberId: 'm1',
          projectId: 'p1',
          projectName: 'api',
          actionId: 'a1',
          actionName: 'serve',
          layer: 0,
          state: 'failed',
          executionId: null,
          blockedBy: [],
          reason: 'port busy',
          attempt: 1,
          maxAttempts: 1,
          nextRetryAt: null,
          startedAt: 1,
          endedAt: 2,
          tolerated: false,
          overridden: false,
          updatedAt: 2,
        },
      ],
    });

    it('reports failed (error) and partial (warning) workspace runs once each', () => {
      notifications.handleWorkspaceEvent({ type: 'run', run: workspaceRun('in_progress') });
      notifications.handleWorkspaceEvent({ type: 'run', run: workspaceRun('completed', 'run-0') });
      // Node (FB-D7b) and info notifications are covered in workspace-node.test.ts.
      expect(events.count()).toBe(3);
      notifications.handleWorkspaceEvent({ type: 'run', run: workspaceRun('failed') });
      notifications.handleWorkspaceEvent({ type: 'run', run: workspaceRun('failed') });
      notifications.handleWorkspaceEvent({ type: 'run', run: workspaceRun('partial', 'run-2') });
      const items = notifications
        .listNotifications()
        .items.filter((item) => /^workspace\.run_(failed|partial)$/.test(item.type));
      expect(items.map((item) => [item.type, item.severity])).toEqual([
        ['workspace.run_partial', 'warning'],
        ['workspace.run_failed', 'error'],
      ]);
      expect(items[1]).toMatchObject({ workspaceId: 'ws-1', body: 'api: port busy' });
      expect(items[1]?.titleKey).toMatch(/^workspace_run_failed(_unnamed)?$/);
      expect(items[0]?.titleKey).toMatch(/^workspace_run_partial(_unnamed)?$/);
    });

    it('reports failed workflow runs as errors and finished ones as info', () => {
      const base: WorkflowRunRecord = {
        id: 'wr-1',
        workflowId: 'wf-1',
        workflowName: 'Release',
        projectId: projectId,
        definition: {},
        trigger: 'manual',
        state: 'running',
        error: null,
        queuedAt: 1,
        startedAt: 2,
        endedAt: null,
      };
      notifications.handleWorkflowEvent({ type: 'run', run: base });
      notifications.handleWorkflowEvent({
        type: 'run',
        run: { ...base, state: 'failed', error: 'step b failed' },
      });
      notifications.handleWorkflowEvent({
        type: 'run',
        run: { ...base, id: 'wr-2', state: 'succeeded' },
      });
      notifications.handleWorkflowEvent({
        type: 'run',
        run: { ...base, id: 'wr-3', state: 'cancelled' },
      });
      const items = notifications.listEvents().items;
      expect(items.map((item) => [item.type, item.severity, item.title])).toEqual([
        ['workflow.run_succeeded', 'info', 'Workflow Release finished'],
        ['workflow.run_failed', 'error', 'Workflow Release failed'],
      ]);
      expect(items.map((item) => [item.titleKey, item.params])).toEqual([
        ['workflow_run_succeeded', { workflow: 'Release' }],
        ['workflow_run_failed', { workflow: 'Release' }],
      ]);
    });
  });

  describe('process and port alerts', () => {
    it('reports an orphan process once per identity', () => {
      const orphan = { pid: 4242, startTicks: 99, command: 'node', projectId };
      notifications.handleProcessOrphan(orphan);
      notifications.handleProcessOrphan(orphan);
      notifications.handleProcessOrphan({ ...orphan, startTicks: 100 }); // pid reused: a new process
      const items = notifications.listNotifications().items;
      expect(items).toHaveLength(2);
      expect(items[0]).toMatchObject({ type: 'process.orphan', severity: 'warning', projectId });
    });

    it('reports a port conflict as a warning', () => {
      notifications.handlePortConflict({
        port: 3000,
        ownerPid: 7,
        ownerCommand: 'vite',
        projectId,
      });
      expect(notifications.listNotifications().items[0]).toMatchObject({
        type: 'port.conflict',
        title: 'Port 3000 is in use',
        titleKey: 'port_conflict',
        bodyKey: 'port_owner',
        params: { port: 3000, command: 'vite', pid: 7 },
      });
    });

    it('words an orphan process and a conflict with an unknown owner by code', () => {
      notifications.handleProcessOrphan({ pid: 11, startTicks: 1, command: 'node srv.js' });
      notifications.handlePortConflict({ port: 4000 });
      const [conflict, orphan] = notifications.listEvents().items;
      expect(orphan).toMatchObject({
        titleKey: 'process_orphan',
        bodyKey: 'process_orphan',
        params: { pid: 11, command: 'node srv.js' },
      });
      expect(conflict).toMatchObject({
        titleKey: 'port_conflict',
        bodyKey: 'port_other_process',
        params: { port: 4000 },
      });
    });

    it('leaves events recorded without wording codes untouched (English title/body stay)', () => {
      const { event } = notifications.notify({
        severity: 'info',
        type: 't',
        title: 'Old',
        body: 'b',
      });
      expect(event.titleKey).toBeUndefined();
      expect(event.params).toBeUndefined();
      expect(event).toMatchObject({ title: 'Old', body: 'b' });
    });
  });

  describe('robustness and retention', () => {
    it('never throws from a handler and reports the failure', () => {
      const broken = new NotificationsService({
        events: {
          insert: () => {
            throw new Error('disk full');
          },
        } as unknown as EventsRepository,
        preferences,
        readOutput: () => ({ entries: [] }),
        onError: (error) => errors.push(error),
      });
      expect(() => broken.handleProcessOrphan({ pid: 1, command: 'x' })).not.toThrow();
      expect(errors).toHaveLength(1);
    });

    it('survives a failing realtime publisher', () => {
      const flaky = new NotificationsService({
        events,
        preferences,
        readOutput: () => ({ entries: [] }),
        publish: () => {
          throw new Error('socket closed');
        },
        onError: (error) => errors.push(error),
      });
      expect(
        flaky.notify({ severity: 'error', type: 't', title: 'x' }).notification,
      ).not.toBeNull();
      expect(errors).toHaveLength(1);
    });

    it('deletes events past the age and count limits', () => {
      const day = 86_400_000;
      const aging = new NotificationsService({
        events,
        preferences,
        readOutput: () => ({ entries: [] }),
        now: () => clock,
        retentionMaxAgeMs: 10 * day,
        retentionMaxEvents: 3,
        pruneEvery: 0,
      });
      clock = 100 * day;
      for (const age of [30, 20, 5, 4, 3, 2, 1]) {
        events.insert({
          severity: 'info',
          type: 't',
          title: `${age}d old`,
          createdAt: clock - age * day,
        });
      }
      // two are older than 10 days, then the newest 3 of the remaining 5 survive
      expect(aging.prune()).toBe(4);
      expect(events.list().items.map((event) => event.title)).toEqual([
        '1d old',
        '2d old',
        '3d old',
      ]);
    });

    it('prunes automatically every N new events', () => {
      const auto = new NotificationsService({
        events,
        preferences,
        readOutput: () => ({ entries: [] }),
        retentionMaxEvents: 2,
        pruneEvery: 3,
      });
      const spy = vi.spyOn(events, 'prune');
      for (let index = 0; index < 4; index += 1) {
        auto.notify({ severity: 'info', type: 't', title: `e${index}` });
      }
      expect(spy).toHaveBeenCalledTimes(1);
      expect(events.count()).toBe(2 + 1);
    });
  });
});
