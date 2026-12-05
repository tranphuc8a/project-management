import type {
  NotificationCreatedEventData,
  NotificationListDto,
  RealtimeEnvelope,
  WorkspaceRunDto,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';
import { OrchestrationHelper, waitUntil } from '../helpers/orchestration';

vi.setConfig({ testTimeout: 40_000, hookTimeout: 30_000 });

// FB-D7b: a failing workspace node becomes one notification (REST + realtime), once per node.

describe('workspace node notifications', () => {
  let fixture: ApiFixture;
  let helper: OrchestrationHelper;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture();
    helper = await OrchestrationHelper.create(fixture);
  });
  afterEach(async () => {
    await fixture.close();
    await helper.cleanup();
  });

  /** A workspace of `count` independent members that all exit with an error at once. */
  async function failingWorkspace(count: number): Promise<{ id: string }> {
    const workspace = (await api('POST', '/api/v1/workspaces', { name: 'Stack' })).json().data as {
      id: string;
    };
    const members = [];
    for (let index = 0; index < count; index += 1) {
      const projectId = await helper.addProject(`bad-${index}`);
      const actionId = await helper.addAction(projectId, 'run', helper.failingScript());
      members.push({ id: `m${index}`, projectId, actionId, readiness: 'succeeded' });
    }
    const put = await api('PUT', `/api/v1/workspaces/${workspace.id}/graph`, {
      members,
      dependencies: [],
    });
    expect(put.statusCode, put.body).toBe(200);
    return workspace;
  }

  async function runToEnd(workspaceId: string): Promise<WorkspaceRunDto> {
    const started = await api('POST', `/api/v1/workspaces/${workspaceId}/start`, { settleMs: 200 });
    expect(started.statusCode, started.body).toBe(202);
    const runId = (started.json().data as WorkspaceRunDto).id;
    return waitUntil(
      async () => {
        const run = (await api('GET', `/api/v1/workspaces/${workspaceId}/runs/${runId}`)).json()
          .data as WorkspaceRunDto;
        return run.status !== 'in_progress' ? run : undefined;
      },
      20_000,
      'the run to finish',
    );
  }

  const list = async (): Promise<NotificationListDto> =>
    (await api('GET', '/api/v1/notifications')).json().data as NotificationListDto;

  it('notifies each failed node once (capped per run) plus one run notification, in REST and realtime', async () => {
    const created: RealtimeEnvelope[] = [];
    fixture.server.realtimeHub.subscribe('notifications', (event) => created.push(event));
    const workspace = await failingWorkspace(5);
    const run = await runToEnd(workspace.id);
    expect(run.status).toBe('failed');
    await waitUntil(
      async () => (await list()).items.some((item) => item.type === 'workspace.run_failed'),
      10_000,
      'the run notification',
    );
    // Give any (wrong) duplicate time to show up.
    await new Promise((resolve) => setTimeout(resolve, 400));

    const items = (await list()).items;
    const nodes = items.filter((item) => item.type === 'workspace.node_failed');
    expect(nodes).toHaveLength(3);
    expect(new Set(nodes.map((item) => item.data.memberId)).size).toBe(3);
    expect(
      nodes.every((item) => item.data.runId === run.id && item.workspaceId === workspace.id),
    ).toBe(true);
    expect(nodes[0]).toMatchObject({ severity: 'error', titleKey: 'workspace_node_failed' });
    const finished = items.filter((item) => item.type === 'workspace.run_failed');
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({
      bodyKey: 'workspace_run_first_node_more',
      params: { more: 4 },
    });
    // The five failed executions have their own (execution.failed) notifications.
    expect(items.filter((item) => item.type.startsWith('workspace.'))).toHaveLength(4);

    const live = created
      .map((event) => (event.data as NotificationCreatedEventData).notification)
      .filter((notification) => notification.workspaceId === workspace.id);
    expect(live.map((notification) => notification.type).sort()).toEqual([
      'workspace.node_failed',
      'workspace.node_failed',
      'workspace.node_failed',
      'workspace.run_failed',
    ]);
  });

  it('creates no notification when the preferences are off, but keeps the history', async () => {
    expect(
      (await api('PUT', '/api/v1/notification-preferences', { enabled: false })).statusCode,
    ).toBe(200);
    const workspace = await failingWorkspace(1);
    await runToEnd(workspace.id);
    await waitUntil(
      async () =>
        (
          (await api('GET', '/api/v1/events?type=workspace.node_failed')).json().data
            .items as unknown[]
        ).length === 1,
      10_000,
      'the node event',
    );
    expect((await list()).items).toEqual([]);
    const events = (await api('GET', '/api/v1/events?type=workspace.node_failed')).json().data
      .items as { notified: boolean }[];
    expect(events.map((event) => event.notified)).toEqual([false]);
  });
});
