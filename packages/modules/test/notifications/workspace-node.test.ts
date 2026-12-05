import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EventsRepository, NotificationPreferencesRepository, openDatabase } from '@dwp/storage';
import {
  MAX_NODE_NOTIFICATIONS,
  NotificationsService,
  type NotificationEvent,
} from '../../src/notifications/service';
import type {
  WorkspaceMemberState,
  WorkspaceRun,
  WorkspaceRunMember,
  WorkspaceRunStatus,
} from '../../src/workspaces/types';

// FB-D7b: notifications per node and per finished run (docs/design/15 §6.6).

function member(id: string, state: WorkspaceMemberState, patch: Partial<WorkspaceRunMember> = {}) {
  return {
    memberId: id,
    projectId: `p-${id}`,
    projectName: `proj-${id}`,
    actionId: `a-${id}`,
    actionName: 'serve',
    layer: 0,
    state,
    executionId: `x-${id}`,
    blockedBy: [],
    reason: state === 'failed' ? 'The process exited with code 2.' : null,
    ...(state === 'failed'
      ? { reasonCode: 'process_exit_code' as const, reasonParams: { code: 2 } }
      : {}),
    attempt: 1,
    maxAttempts: 1,
    nextRetryAt: null,
    startedAt: 1,
    endedAt: state === 'failed' ? 10 : null,
    tolerated: false,
    overridden: false,
    updatedAt: 2,
    ...patch,
  } satisfies WorkspaceRunMember;
}

function run(
  status: WorkspaceRunStatus,
  members: WorkspaceRunMember[],
  patch: Partial<WorkspaceRun> = {},
): WorkspaceRun {
  return {
    id: 'run-1',
    workspaceId: 'ws-1',
    operation: 'start',
    status,
    startedAt: 1,
    finishedAt: status === 'in_progress' ? null : 5,
    scope: null,
    resumeOf: null,
    summary: {
      total: members.length,
      waiting: 0,
      active: 0,
      succeeded: 0,
      failed: 0,
      tolerated: 0,
      blocked: 0,
      skipped: 0,
      stopped: 0,
    },
    failurePolicy: 'continue',
    maxConcurrency: null,
    graphRevision: 0,
    members,
    ...patch,
  };
}

describe('workspace node and run notifications', () => {
  let database: ReturnType<typeof openDatabase>;
  let events: EventsRepository;
  let preferences: NotificationPreferencesRepository;
  let notifications: NotificationsService;
  let published: NotificationEvent[];
  let errors: unknown[];
  let clock: number;

  const feed = (snapshot: WorkspaceRun) =>
    notifications.handleWorkspaceEvent({ type: 'run', run: snapshot });
  const nodeEvents = () =>
    notifications.listEvents().items.filter((item) => item.type === 'workspace.node_failed');

  beforeEach(() => {
    database = openDatabase(':memory:');
    events = new EventsRepository(database);
    preferences = new NotificationPreferencesRepository(database);
    published = [];
    errors = [];
    clock = 1_000_000;
    notifications = new NotificationsService({
      events,
      preferences,
      readOutput: () => ({ entries: [] }),
      workspaceName: () => 'Stack',
      publish: (event) => published.push(event),
      onError: (error) => errors.push(error),
      now: () => (clock += 1000),
    });
  });
  afterEach(() => {
    database.close();
    expect(errors).toEqual([]);
  });

  it('notifies a node that failed for good, with the link data and wording codes', () => {
    feed(run('in_progress', [member('m1', 'running'), member('m2', 'failed')]));
    const [item, ...rest] = nodeEvents();
    expect(rest).toEqual([]);
    expect(item).toMatchObject({
      severity: 'error',
      type: 'workspace.node_failed',
      workspaceId: 'ws-1',
      projectId: 'p-m2',
      titleKey: 'workspace_node_failed',
      bodyKey: 'workspace_node_exit_code',
      params: { node: 'proj-m2 · serve', name: 'Stack', code: 2 },
      data: { runId: 'run-1', memberId: 'm2', attempt: 1, executionId: 'x-m2' },
      notified: true,
    });
    expect(published.map((event) => event.type)).toEqual(['created']);
  });

  it('words a timed-out node as such', () => {
    feed(
      run('in_progress', [
        member('m1', 'failed', { reasonCode: 'process_timed_out', reason: 'Timed out.' }),
      ]),
    );
    expect(nodeEvents()[0]).toMatchObject({
      titleKey: 'workspace_node_timed_out',
      bodyKey: 'workspace_node_timeout',
    });
  });

  it('does not notify intermediate retries, blocked, skipped or tolerated nodes', () => {
    feed(
      run('in_progress', [
        member('m1', 'retrying', { attempt: 1, maxAttempts: 3, nextRetryAt: 99 }),
        member('m2', 'blocked'),
        member('m3', 'skipped'),
        member('m4', 'failed', { tolerated: true }),
      ]),
    );
    expect(nodeEvents()).toHaveLength(0);
  });

  it('notifies once the retries are exhausted, and only once however often it is seen', () => {
    const retrying = member('m1', 'retrying', { attempt: 2, maxAttempts: 3 });
    feed(run('in_progress', [retrying]));
    const exhausted = member('m1', 'failed', {
      attempt: 3,
      maxAttempts: 3,
      reasonCode: 'retries_exhausted',
      reasonParams: { attempts: 3, detail: 'x' },
      reason: 'Failed after 3 attempts: x',
    });
    for (let index = 0; index < 5; index += 1) feed(run('in_progress', [exhausted]));
    const items = nodeEvents();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      bodyKey: 'workspace_node_retries_exhausted',
      params: { attempts: 3 },
      data: { attempt: 3 },
    });
  });

  it('keeps the dedupe after a restart (a fresh service sees the same snapshot)', () => {
    const snapshot = run('in_progress', [member('m1', 'failed')]);
    feed(snapshot);
    const again = new NotificationsService({
      events,
      preferences,
      readOutput: () => ({ entries: [] }),
      onError: (error) => errors.push(error),
      now: () => (clock += 1000),
    });
    again.handleWorkspaceEvent({ type: 'run', run: snapshot });
    expect(nodeEvents()).toHaveLength(1);
  });

  it('notifies again for a later attempt of the same node (a manual retry that fails again)', () => {
    feed(run('in_progress', [member('m1', 'failed', { attempt: 1 })]));
    feed(run('in_progress', [member('m1', 'failed', { attempt: 2 })]));
    expect(nodeEvents().map((item) => item.data.attempt)).toEqual([2, 1]);
  });

  it('caps node notifications per run and folds the rest into the run notification', () => {
    const many = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id, index) =>
      member(id, 'failed', { endedAt: 10 + index }),
    );
    feed(run('in_progress', many));
    expect(nodeEvents()).toHaveLength(MAX_NODE_NOTIFICATIONS);
    feed(run('failed', many));
    const finished = notifications
      .listEvents()
      .items.find((item) => item.type === 'workspace.run_failed');
    expect(finished).toMatchObject({
      severity: 'error',
      bodyKey: 'workspace_run_first_node_more',
      params: { node: 'proj-m1 · serve', more: 4, name: 'Stack' },
      data: { runId: 'run-1', firstFailedMemberId: 'm1' },
    });
    // 3 node notifications + 1 run notification, never 6.
    expect(notifications.listNotifications().items).toHaveLength(MAX_NODE_NOTIFICATIONS + 1);
    // Another run gets its own budget.
    feed(run('in_progress', [member('m1', 'failed')], { id: 'run-2' }));
    expect(nodeEvents()).toHaveLength(MAX_NODE_NOTIFICATIONS + 1);
  });

  it('names the first failed node (by end time) in a failed or partial run, once per run', () => {
    const members = [
      member('m1', 'failed', { endedAt: 30 }),
      member('m2', 'failed', { endedAt: 20 }),
      member('m3', 'blocked', { blockedBy: ['m2'] }),
    ];
    feed(run('partial', members));
    feed(run('partial', members));
    const items = notifications
      .listEvents()
      .items.filter((item) => item.type === 'workspace.run_partial');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      severity: 'warning',
      bodyKey: 'workspace_run_first_node_more',
      params: { node: 'proj-m2 · serve', more: 2 },
      data: { firstFailedMemberId: 'm2', failedMembers: ['m1', 'm2', 'm3'] },
    });
    // The legacy English body still lists every failed member.
    expect(items[0]?.body).toContain('proj-m1');
  });

  it('reports a completed start run and a cancelled run as info, but not a completed stop run', () => {
    feed(run('completed', [member('m1', 'succeeded')], { id: 'run-a' }));
    feed(run('completed', [member('m1', 'stopped')], { id: 'run-b', operation: 'stop' }));
    feed(run('cancelled', [member('m1', 'stopped')], { id: 'run-c' }));
    const items = notifications.listEvents().items;
    expect(items.map((item) => [item.type, item.severity, item.titleKey])).toEqual([
      ['workspace.run_cancelled', 'info', 'workspace_run_cancelled'],
      ['workspace.run_completed', 'info', 'workspace_run_completed'],
    ]);
    expect(items[1]?.bodyKey).toBeUndefined();
    expect(items[1]?.data).toMatchObject({ runId: 'run-a', status: 'completed' });
  });

  it('respects the preferences: disabled or a higher minimum severity creates no notification', () => {
    notifications.setPreference(null, { minSeverity: 'error' });
    feed(run('completed', [member('m1', 'succeeded')], { id: 'run-a' }));
    feed(run('in_progress', [member('m1', 'failed')], { id: 'run-b' }));
    expect(notifications.listNotifications().items.map((item) => item.type)).toEqual([
      'workspace.node_failed',
    ]);
    // The completed run is still in the history, only muted.
    expect(
      notifications.listEvents().items.find((item) => item.type === 'workspace.run_completed'),
    ).toMatchObject({ notified: false });

    notifications.setPreference(null, { enabled: false });
    feed(run('in_progress', [member('m9', 'failed')], { id: 'run-c' }));
    expect(notifications.listNotifications().items).toHaveLength(1);
    expect(nodeEvents()).toHaveLength(2);
  });

  it('follows the preference of the node project over the global one', () => {
    notifications.setPreference('p-m1', { enabled: false });
    feed(run('in_progress', [member('m1', 'failed'), member('m2', 'failed')]));
    const notified = notifications.listNotifications().items;
    expect(notified.map((item) => item.data.memberId)).toEqual(['m2']);
    expect(nodeEvents()).toHaveLength(2);
  });

  it('asks for a desktop notification only when the user opted in', () => {
    notifications.setPreference(null, { browser: true });
    feed(run('in_progress', [member('m1', 'failed')]));
    expect(notifications.listNotifications().items[0]?.browserDelivery.requested).toBe(true);
  });
});
