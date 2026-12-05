import type {
  RealtimeEnvelope,
  WorkflowNodeStateEventData,
  WorkflowRunStateEventData,
  WorkflowsChangedEventData,
  WorkspaceNodeStateEventData,
  WorkspaceRunDto,
  WorkspaceRunEventData,
  WorkspaceRunStateEventData,
  WorkspacesChangedEventData,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAllowedTopic } from '../../src/realtime/routes';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';
import { OrchestrationHelper, waitUntil } from '../helpers/orchestration';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

describe('workspace and workflow realtime events', () => {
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

  function collect(topic: string): RealtimeEnvelope[] {
    const events: RealtimeEnvelope[] = [];
    fixture.server.realtimeHub.subscribe(topic, (event) => events.push(event));
    return events;
  }

  const sequential = (events: RealtimeEnvelope[]): number[] => events.map((event) => event.seq);

  it('accepts the new topics and nothing outside the allow-list', () => {
    for (const topic of [
      'workspaces',
      'workflows',
      'workspace:abc-123',
      'workflow-run:0b1c2d3e-0000-4000-8000-000000000000',
      'workflow:abc',
    ]) {
      expect(isAllowedTopic(topic), topic).toBe(true);
    }
    for (const topic of [
      'workspace:',
      'workspace:../x',
      'workspace:a b',
      'workflow-run:a/b',
      'workspaces:abc',
      'workflow-runs',
      'workspacex',
    ]) {
      expect(isAllowedTopic(topic), topic).toBe(false);
    }
  });

  it('publishes full workspace run snapshots on workspace:<id> and change hints on workspaces', async () => {
    const changes = collect('workspaces');
    const created = await api('POST', '/api/v1/workspaces', { name: 'Realtime' });
    const workspaceId = created.json().data.id as string;
    const topicEvents = collect(`workspace:${workspaceId}`);
    // The aggregated snapshots are coalesced (at most 4 per second); deltas share the topic.
    const snapshotEvents = (): RealtimeEnvelope[] =>
      topicEvents.filter((event) => event.type === 'workspace.run');

    const secret = 'realtime-secret-override';
    const projects = [await helper.addProject('rt-db'), await helper.addProject('rt-api')];
    const actions = [
      await helper.addAction(projects[0] as string, 'db', helper.serviceScript('rt-db')),
      await helper.addAction(
        projects[1] as string,
        'api',
        helper.serviceScript('rt-api', ['rt-db']),
      ),
    ];
    const put = await api('PUT', `/api/v1/workspaces/${workspaceId}/graph`, {
      members: [
        {
          id: 'db',
          projectId: projects[0],
          actionId: actions[0],
          envOverrides: { RT_TOKEN: secret },
        },
        { id: 'api', projectId: projects[1], actionId: actions[1] },
      ],
      dependencies: [{ memberId: 'api', dependsOnMemberId: 'db' }],
    });
    expect(put.statusCode, put.body).toBe(200);

    const started = await api('POST', `/api/v1/workspaces/${workspaceId}/start`, {
      settleMs: 300,
    });
    const first = started.json().data as WorkspaceRunDto;
    await waitUntil(
      () =>
        snapshotEvents().some(
          (event) => (event.data as WorkspaceRunEventData).run.status === 'completed',
        ),
      15_000,
      'the completed snapshot',
    );
    const stopped = (await api('POST', `/api/v1/workspaces/${workspaceId}/stop`)).json()
      .data as WorkspaceRunDto;
    await waitUntil(
      () =>
        snapshotEvents().some((event) => {
          const run = (event.data as WorkspaceRunEventData).run;
          return run.id === stopped.id && run.status === 'completed';
        }),
      15_000,
      'the completed stop snapshot',
    );

    // Topic, type and increasing seq (snapshots and deltas share one sequence).
    const workspaceEvents = snapshotEvents();
    expect(workspaceEvents.length).toBeGreaterThan(3);
    for (const event of topicEvents) {
      expect(event).toMatchObject({ v: 1, topic: `workspace:${workspaceId}` });
      expect([
        'workspace.run',
        'workspace.node.state',
        'workspace.run.state',
        'workspace.member.live',
      ]).toContain(event.type);
    }
    expect(sequential(topicEvents)).toEqual(topicEvents.map((_, index) => index + 1));

    // Deltas: one `workspace.node.state` per transition and a `workspace.run.state` per status.
    const nodeDeltas = topicEvents
      .filter((event) => event.type === 'workspace.node.state')
      .map((event) => event.data as WorkspaceNodeStateEventData);
    expect(nodeDeltas.every((delta) => delta.runId.length > 0)).toBe(true);
    const nodeStatesOf = (runId: string, memberId: string): string[] =>
      nodeDeltas
        .filter((delta) => delta.runId === runId && delta.node.memberId === memberId)
        .map((delta) => delta.node.state);
    expect(nodeStatesOf(first.id, 'db')).toContain('running');
    expect(nodeStatesOf(first.id, 'api')).toContain('running');
    const runStates = topicEvents
      .filter((event) => event.type === 'workspace.run.state')
      .map((event) => (event.data as WorkspaceRunStateEventData).run);
    expect(runStates.filter((run) => run.id === first.id).map((run) => run.status)).toEqual([
      'in_progress',
      'completed',
    ]);

    // Every event is a complete snapshot, not a delta.
    const runs = workspaceEvents.map((event) => (event.data as WorkspaceRunEventData).run);
    for (const run of runs) {
      expect(run.workspaceId).toBe(workspaceId);
      expect(run.members.map((member) => member.memberId).sort()).toEqual(['api', 'db']);
      for (const member of run.members) {
        expect(member).toEqual({
          memberId: expect.any(String),
          projectId: expect.any(String),
          projectName: expect.stringMatching(/^rt-/),
          actionId: expect.any(String),
          actionName: expect.any(String),
          layer: expect.any(Number),
          state: expect.any(String),
          executionId: member.executionId === null ? null : expect.any(String),
          blockedBy: [],
          reason: null,
          attempt: expect.any(Number),
          maxAttempts: expect.any(Number),
          nextRetryAt: null,
          startedAt: member.startedAt === null ? null : expect.any(Number),
          endedAt: member.endedAt === null ? null : expect.any(Number),
          tolerated: false,
          overridden: false,
          updatedAt: expect.any(Number),
        });
      }
    }
    // The first snapshot of the start run is what the 202 answer carried.
    const startSnapshots = runs.filter((run) => run.id === first.id);
    expect(startSnapshots[0]).toEqual(first);
    expect(startSnapshots[0]?.members.every((member) => member.state === 'pending')).toBe(true);
    expect(startSnapshots[0]?.status).toBe('in_progress');
    const completed = startSnapshots.find((run) => run.status === 'completed');
    expect(completed?.members.map((member) => member.state)).toEqual(['running', 'running']);
    expect(completed?.finishedAt).toEqual(expect.any(Number));
    // The api never reports running before the db did.
    const firstRunning = (memberId: string) =>
      startSnapshots.findIndex(
        (run) => run.members.find((member) => member.memberId === memberId)?.state === 'running',
      );
    expect(firstRunning('db')).toBeGreaterThanOrEqual(0);
    expect(firstRunning('db')).toBeLessThanOrEqual(firstRunning('api'));
    const stopSnapshots = runs.filter((run) => run.id === stopped.id);
    expect(stopSnapshots[0]?.operation).toBe('stop');
    expect(stopSnapshots.at(-1)?.members.map((member) => member.state)).toEqual([
      'stopped',
      'stopped',
    ]);

    // Resuming from the hub returns the same events.
    const resumed = fixture.server.realtimeHub.resume(`workspace:${workspaceId}`, 0);
    expect(resumed.snapshotRequired).toBe(false);
    expect(resumed.events.map((event) => event.seq)).toEqual(sequential(topicEvents));

    // Hints on the list topic.
    expect(sequential(changes)).toEqual(changes.map((_, index) => index + 1));
    const hints = changes.map((event) => event.data as WorkspacesChangedEventData);
    expect(changes.every((event) => event.type === 'workspaces.changed')).toBe(true);
    expect(hints.slice(0, 2)).toEqual([
      { id: workspaceId, change: 'created' },
      { id: workspaceId, change: 'graph' },
    ]);
    const runHints = hints.filter((hint) => hint.change === 'run');
    expect(runHints.length).toBeGreaterThan(2);
    expect(runHints.at(-1)).toEqual({
      id: workspaceId,
      change: 'run',
      runId: stopped.id,
      operation: 'stop',
      status: 'completed',
    });

    // Override values never appear in events.
    expect(JSON.stringify([...topicEvents, ...changes])).not.toContain(secret);
  });

  it('announces workspace create, update and delete on the workspaces topic', async () => {
    const changes = collect('workspaces');
    const id = (await api('POST', '/api/v1/workspaces', { name: 'Hints' })).json().data
      .id as string;
    await api('PATCH', `/api/v1/workspaces/${id}`, { description: 'x' });
    await api('DELETE', `/api/v1/workspaces/${id}`);
    expect(changes.map((event) => event.data)).toEqual([
      { id, change: 'created' },
      { id, change: 'updated' },
      { id, change: 'deleted' },
    ]);
  });

  it('publishes workflow run and node transitions on workflow-run:<id> and change hints on workflows', async () => {
    const workflowChanges = collect('workflows');
    const created = await api('POST', '/api/v1/workflows', {
      name: 'Realtime flow',
      projectId: fixture.projectId,
      definition: {
        nodes: [
          {
            id: 'a',
            type: 'script',
            script: { executable: process.execPath, args: ['-e', "console.log('a-out')"] },
          },
          {
            id: 'b',
            type: 'script',
            script: { executable: process.execPath, args: ['-e', 'process.exit(4)'] },
          },
        ],
        edges: [{ from: 'a', to: 'b' }],
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const workflowId = created.json().data.id as string;

    const started = await api('POST', `/api/v1/workflows/${workflowId}/run`);
    const queued = started.json().data as { id: string };
    const runEvents = collect(`workflow-run:${queued.id}`);
    // The first events can already be past by the time we subscribed: read what the hub kept.
    await waitUntil(
      async () =>
        (await api('GET', `/api/v1/workflow-runs/${queued.id}`)).json().data.state === 'failed',
      15_000,
      'the run to fail',
    );
    const topic = `workflow-run:${queued.id}`;
    const resumed = fixture.server.realtimeHub.resume(topic, 0);
    expect(resumed.snapshotRequired).toBe(false);
    const events = resumed.events;
    expect(runEvents.length).toBeLessThanOrEqual(events.length);

    expect(sequential(events)).toEqual(events.map((_, index) => index + 1));
    for (const event of events) {
      expect(event.topic).toBe(topic);
      expect(['workflow.run.state', 'workflow.node.state']).toContain(event.type);
    }
    const runStates = events
      .filter((event) => event.type === 'workflow.run.state')
      .map((event) => (event.data as WorkflowRunStateEventData).run);
    expect(runStates.map((run) => run.state)).toEqual(['queued', 'running', 'failed']);
    expect(runStates[0]).toMatchObject({
      id: queued.id,
      workflowId,
      workflowName: 'Realtime flow',
    });
    expect(runStates.every((run) => !('definition' in run))).toBe(true);

    const nodeEvents = events
      .filter((event) => event.type === 'workflow.node.state')
      .map((event) => event.data as WorkflowNodeStateEventData);
    expect(nodeEvents.every((data) => data.runId === queued.id)).toBe(true);
    const nodeStates = (nodeId: string) =>
      nodeEvents.filter((data) => data.node.nodeId === nodeId).map((data) => data.node.state);
    expect(nodeStates('a')).toEqual(expect.arrayContaining(['running', 'succeeded']));
    expect(nodeStates('a').at(-1)).toBe('succeeded');
    expect(nodeStates('b').at(-1)).toBe('failed');
    const lastB = nodeEvents.filter((data) => data.node.nodeId === 'b').at(-1);
    expect(lastB?.node).toMatchObject({ exitCode: 4, state: 'failed' });
    const lastA = nodeEvents.filter((data) => data.node.nodeId === 'a').at(-1);
    expect(lastA?.node.output).toBe('a-out\n');

    // List hints: definition CRUD carries only the id, run changes add runId and state.
    const hints = workflowChanges.map((event) => event.data as WorkflowsChangedEventData);
    expect(workflowChanges.every((event) => event.type === 'workflows.changed')).toBe(true);
    expect(sequential(workflowChanges)).toEqual(workflowChanges.map((_, index) => index + 1));
    expect(hints[0]).toEqual({ id: workflowId });
    const runHints = hints.filter((hint) => hint.runId === queued.id);
    expect(runHints.map((hint) => hint.state)).toEqual(['queued', 'running', 'failed']);
    expect(runHints.every((hint) => hint.id === workflowId)).toBe(true);
  });
});
