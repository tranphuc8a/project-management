import type {
  ExecutionDto,
  RealtimeEnvelope,
  WorkspaceDetailDto,
  WorkspaceDto,
  WorkspaceGraphDto,
  WorkspaceMemberDto,
  WorkspaceReadinessDto,
  WorkspaceRunDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';
import { expectApiError, isAlive, OrchestrationHelper, waitUntil } from '../helpers/orchestration';

vi.setConfig({ testTimeout: 40_000, hookTimeout: 40_000 });

type ServiceName = 'db' | 'cache' | 'api' | 'worker' | 'web';

describe('workspace API routes', () => {
  let fixture: ApiFixture;
  let helper: OrchestrationHelper;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture({ maxConcurrentExecutions: 8 });
    helper = await OrchestrationHelper.create(fixture);
  });

  afterEach(async () => {
    // Stops anything still running, then removes processes a failed test left behind.
    await fixture.close();
    await helper.cleanup();
  });

  async function createWorkspace(name = 'Stack', extra: object = {}): Promise<WorkspaceDto> {
    const response = await api('POST', '/api/v1/workspaces', { name, ...extra });
    expect(response.statusCode, response.body).toBe(201);
    return response.json().data as WorkspaceDto;
  }

  /**
   * Five services: db and cache have no dependencies; api and worker need db; web needs both api
   * and worker (a diamond), so layers are [db, cache], [api, worker], [web].
   */
  async function buildStack(options: { failing?: ServiceName[]; env?: boolean } = {}) {
    const workspace = await createWorkspace();
    const deps: Record<ServiceName, ServiceName[]> = {
      db: [],
      cache: [],
      api: ['db'],
      worker: ['db'],
      web: ['api', 'worker'],
    };
    const names = Object.keys(deps) as ServiceName[];
    const projectIds = {} as Record<ServiceName, string>;
    const actionIds = {} as Record<ServiceName, string>;
    for (const name of names) {
      projectIds[name] = await helper.addProject(`svc-${name}`);
      actionIds[name] = await helper.addAction(
        projectIds[name],
        `run-${name}`,
        options.failing?.includes(name)
          ? helper.failingScript()
          : helper.serviceScript(name, deps[name]),
      );
    }
    const memberId = (name: ServiceName) => `m-${name}`;
    const put = await api('PUT', `/api/v1/workspaces/${workspace.id}/graph`, {
      members: names.map((name) => ({
        id: memberId(name),
        projectId: projectIds[name],
        actionId: actionIds[name],
        role: name,
        // A member that exits at once is judged on its exit, not on how long it stayed up.
        ...(options.failing?.includes(name) ? { readiness: 'succeeded' } : {}),
        ...(options.env && name === 'db' ? { envOverrides: { WS_GREETING: 'hello-from-db' } } : {}),
      })),
      dependencies: names.flatMap((name) =>
        deps[name].map((dep) => ({ memberId: memberId(name), dependsOnMemberId: memberId(dep) })),
      ),
    });
    expect(put.statusCode, put.body).toBe(200);
    const nameOf = new Map(names.map((name) => [memberId(name), name]));
    return { workspace, names, projectIds, actionIds, memberId, nameOf };
  }

  const startRun = async (workspaceId: string, body: object = { settleMs: 400 }) => {
    const response = await api('POST', `/api/v1/workspaces/${workspaceId}/start`, body);
    expect(response.statusCode, response.body).toBe(202);
    return response.json().data as WorkspaceRunDto;
  };

  const getRun = async (workspaceId: string, runId: string): Promise<WorkspaceRunDto> => {
    const response = await api('GET', `/api/v1/workspaces/${workspaceId}/runs/${runId}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as WorkspaceRunDto;
  };

  const waitForRun = async (workspaceId: string, runId: string): Promise<WorkspaceRunDto> => {
    let last = '';
    try {
      return await waitUntil(
        async () => {
          const run = await getRun(workspaceId, runId);
          last = run.members.map((m) => `${m.projectName}:${m.state}:${m.reason ?? ''}`).join(' ');
          return run.status !== 'in_progress' ? run : undefined;
        },
        20_000,
        'the workspace run to finish',
      );
    } catch (error) {
      throw new Error(`${(error as Error).message} Last members: ${last}`);
    }
  };

  const stateByName = (run: WorkspaceRunDto, nameOf: Map<string, ServiceName>) =>
    Object.fromEntries(run.members.map((member) => [nameOf.get(member.memberId), member.state]));

  describe('workspaces', () => {
    it('requires the local session', async () => {
      const response = await fixture.server.inject({ method: 'GET', url: '/api/v1/workspaces' });
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.statusCode).toBeLessThan(500);
    });

    it('creates, lists, reads, updates and deletes workspaces', async () => {
      expect((await api('GET', '/api/v1/workspaces')).json().data).toEqual([]);
      const created = await createWorkspace('Backend', { description: 'APIs' });
      expect(created).toMatchObject({
        name: 'Backend',
        description: 'APIs',
        sharedEnvProfileId: null,
      });
      await createWorkspace('Another');

      const list = (await api('GET', '/api/v1/workspaces')).json().data as WorkspaceDto[];
      expect(list.map((entry) => entry.name)).toEqual(['Another', 'Backend']);

      const detail = (await api('GET', `/api/v1/workspaces/${created.id}`)).json()
        .data as WorkspaceDetailDto;
      expect(detail).toMatchObject({
        workspace: { id: created.id },
        members: [],
        dependencies: [],
      });

      const patched = await api('PATCH', `/api/v1/workspaces/${created.id}`, {
        name: 'Backend 2',
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json().data).toMatchObject({ name: 'Backend 2', description: 'APIs' });

      const removed = await api('DELETE', `/api/v1/workspaces/${created.id}`);
      expect(removed.statusCode).toBe(204);
      expectApiError(
        await api('GET', `/api/v1/workspaces/${created.id}`),
        404,
        'NOT_FOUND',
        'WORKSPACE_NOT_FOUND',
      );
      expectApiError(
        await api('DELETE', `/api/v1/workspaces/${created.id}`),
        404,
        'NOT_FOUND',
        'WORKSPACE_NOT_FOUND',
      );
    });

    it('rejects invalid bodies, duplicate names and unknown shared profiles', async () => {
      const bad = await api('POST', '/api/v1/workspaces', { name: '   ' });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error.code).toBe('VALIDATION_FAILED');
      const created = await createWorkspace('Same');
      expectApiError(
        await api('POST', '/api/v1/workspaces', { name: 'Same' }),
        409,
        'CONFLICT',
        'WORKSPACE_NAME_CONFLICT',
      );
      expect((await api('PATCH', `/api/v1/workspaces/${created.id}`, {})).statusCode).toBe(400);
      expectApiError(
        await api('POST', '/api/v1/workspaces', { name: 'X', sharedEnvProfileId: 'nope' }),
        422,
        'VALIDATION_FAILED',
        'WORKSPACE_REFERENCE_INVALID',
      );
      expectApiError(
        await api('PATCH', '/api/v1/workspaces/missing', { name: 'Y' }),
        404,
        'NOT_FOUND',
        'WORKSPACE_NOT_FOUND',
      );
    });
  });

  describe('members and graph', () => {
    it('adds, updates and removes members and returns env override names only', async () => {
      const workspace = await createWorkspace();
      const projectId = await helper.addProject('one');
      const actionId = await helper.addAction(projectId, 'a1', 'console.log(1)');
      const secret = 'super-secret-override-value-42';

      const added = await api('POST', `/api/v1/workspaces/${workspace.id}/members`, {
        projectId,
        actionId,
        role: 'service',
        envOverrides: { WS_TOKEN: secret, WS_MODE: 'dev' },
      });
      expect(added.statusCode, added.body).toBe(201);
      const member = added.json().data as WorkspaceMemberDto;
      expect(member).toMatchObject({
        workspaceId: workspace.id,
        projectId,
        actionId,
        role: 'service',
        envOverrideKeys: ['WS_MODE', 'WS_TOKEN'],
      });
      expect(added.body).not.toContain(secret);

      const detail = await api('GET', `/api/v1/workspaces/${workspace.id}`);
      expect(detail.body).not.toContain(secret);
      expect(detail.json().data.members[0].envOverrideKeys).toEqual(['WS_MODE', 'WS_TOKEN']);

      const patched = await api(
        'PATCH',
        `/api/v1/workspaces/${workspace.id}/members/${member.id}`,
        { role: 'db', readiness: 'succeeded', envOverrides: { WS_ONLY: secret } },
      );
      expect(patched.statusCode, patched.body).toBe(200);
      expect(patched.json().data).toMatchObject({
        role: 'db',
        readiness: 'succeeded',
        envOverrideKeys: ['WS_ONLY'],
      });
      expect(patched.body).not.toContain(secret);

      const removed = await api(
        'DELETE',
        `/api/v1/workspaces/${workspace.id}/members/${member.id}`,
      );
      expect(removed.statusCode).toBe(204);
      expectApiError(
        await api('DELETE', `/api/v1/workspaces/${workspace.id}/members/${member.id}`),
        404,
        'NOT_FOUND',
        'WORKSPACE_MEMBER_NOT_FOUND',
      );
    });

    it('rejects duplicate members, unknown projects, foreign actions and members of other workspaces', async () => {
      const workspace = await createWorkspace('A');
      const other = await createWorkspace('B');
      const projectId = await helper.addProject('one');
      const otherProject = await helper.addProject('two');
      const actionId = await helper.addAction(projectId, 'a1', 'console.log(1)');
      const foreignAction = await helper.addAction(otherProject, 'a2', 'console.log(1)');

      const url = `/api/v1/workspaces/${workspace.id}/members`;
      const first = await api('POST', url, { projectId, actionId });
      expect(first.statusCode).toBe(201);
      expectApiError(
        await api('POST', url, { projectId, actionId }),
        409,
        'CONFLICT',
        'WORKSPACE_MEMBER_CONFLICT',
      );
      expectApiError(
        await api('POST', url, { projectId: 'no-such-project' }),
        422,
        'VALIDATION_FAILED',
        'WORKSPACE_REFERENCE_INVALID',
      );
      expectApiError(
        await api('POST', url, { projectId, actionId: foreignAction }),
        422,
        'VALIDATION_FAILED',
        'WORKSPACE_REFERENCE_INVALID',
      );
      expectApiError(
        await api('POST', '/api/v1/workspaces/missing/members', { projectId }),
        404,
        'NOT_FOUND',
        'WORKSPACE_NOT_FOUND',
      );

      // A member is only reachable through the workspace that owns it.
      const memberId = first.json().data.id as string;
      expectApiError(
        await api('PATCH', `/api/v1/workspaces/${other.id}/members/${memberId}`, { role: 'x' }),
        404,
        'NOT_FOUND',
        'WORKSPACE_MEMBER_NOT_FOUND',
      );
      expectApiError(
        await api('DELETE', `/api/v1/workspaces/${other.id}/members/${memberId}`),
        404,
        'NOT_FOUND',
        'WORKSPACE_MEMBER_NOT_FOUND',
      );
    });

    it('replaces the graph atomically and reports layers and start/stop orders', async () => {
      const { workspace, names, memberId } = await buildStack({ env: true });
      const graph = (await api('GET', `/api/v1/workspaces/${workspace.id}/graph`)).json()
        .data as WorkspaceGraphDto;
      expect(graph.members.sort()).toEqual(names.map(memberId).sort());
      expect(graph.layers.map((layer) => [...layer].sort())).toEqual([
        [memberId('cache'), memberId('db')].sort(),
        [memberId('api'), memberId('worker')].sort(),
        [memberId('web')],
      ]);
      const index = (id: string) => graph.startOrder.indexOf(id);
      expect(index(memberId('db'))).toBeLessThan(index(memberId('api')));
      expect(index(memberId('api'))).toBeLessThan(index(memberId('web')));
      expect(index(memberId('worker'))).toBeLessThan(index(memberId('web')));
      expect(graph.stopOrder).toEqual([...graph.startOrder].reverse());

      const detail = (await api('GET', `/api/v1/workspaces/${workspace.id}`)).json()
        .data as WorkspaceDetailDto;
      expect(detail.members.find((entry) => entry.id === memberId('db'))?.envOverrideKeys).toEqual([
        'WS_GREETING',
      ]);
      expect(JSON.stringify(detail)).not.toContain('hello-from-db');
    });

    it('rejects cycles (naming the chain), self references, unknown and duplicate edges and keeps the old graph', async () => {
      const { workspace, names, projectIds, actionIds, memberId } = await buildStack();
      const before = (await api('GET', `/api/v1/workspaces/${workspace.id}`)).body;
      const members = names.map((name) => ({
        id: memberId(name),
        projectId: projectIds[name],
        actionId: actionIds[name],
      }));
      const put = (dependencies: object[], list: object[] = members) =>
        api('PUT', `/api/v1/workspaces/${workspace.id}/graph`, { members: list, dependencies });
      const edge = (a: ServiceName, b: ServiceName) => ({
        memberId: memberId(a),
        dependsOnMemberId: memberId(b),
      });

      const cycle = expectApiError(
        await put([edge('api', 'db'), edge('web', 'api'), edge('db', 'web')]),
        422,
        'VALIDATION_FAILED',
        'WORKSPACE_GRAPH_INVALID',
      );
      expect(cycle.reason).toBe('cycle');
      const chain = cycle.cycle as string[];
      expect(chain.length).toBeGreaterThanOrEqual(4);
      expect(chain[0]).toBe(chain.at(-1));
      expect(new Set(chain)).toEqual(new Set([memberId('db'), memberId('api'), memberId('web')]));

      expect(
        expectApiError(
          await put([edge('api', 'api')]),
          422,
          'VALIDATION_FAILED',
          'WORKSPACE_GRAPH_INVALID',
        ),
      ).toMatchObject({ reason: 'self_dependency', memberId: memberId('api') });

      expect(
        expectApiError(
          await put([{ memberId: memberId('api'), dependsOnMemberId: 'stranger' }]),
          422,
          'VALIDATION_FAILED',
          'WORKSPACE_GRAPH_INVALID',
        ),
      ).toMatchObject({ reason: 'unknown_member', memberId: 'stranger' });

      expect(
        expectApiError(
          await put([edge('api', 'db'), edge('api', 'db')]),
          422,
          'VALIDATION_FAILED',
          'WORKSPACE_GRAPH_INVALID',
        ),
      ).toMatchObject({ reason: 'duplicate_dependency' });

      expectApiError(
        await put([], [...members, { projectId: 'no-such-project' }]),
        422,
        'VALIDATION_FAILED',
        'WORKSPACE_REFERENCE_INVALID',
      );
      expect((await put([], 'not-an-array' as unknown as object[])).statusCode).toBe(400);

      // Nothing above changed the stored graph.
      expect((await api('GET', `/api/v1/workspaces/${workspace.id}`)).body).toBe(before);
    });

    it('adds and removes single dependencies and refuses ones that would close a cycle', async () => {
      const workspace = await createWorkspace();
      const ids: string[] = [];
      for (const name of ['p1', 'p2']) {
        const projectId = await helper.addProject(name);
        const response = await api('POST', `/api/v1/workspaces/${workspace.id}/members`, {
          projectId,
        });
        ids.push(response.json().data.id as string);
      }
      const [a, b] = ids as [string, string];
      const url = `/api/v1/workspaces/${workspace.id}/dependencies`;
      const added = await api('POST', url, { memberId: a, dependsOnMemberId: b });
      expect(added.statusCode, added.body).toBe(201);
      expect(added.json().data).toMatchObject({ memberId: a, dependsOnMemberId: b });
      const cycle = expectApiError(
        await api('POST', url, { memberId: b, dependsOnMemberId: a }),
        422,
        'VALIDATION_FAILED',
        'WORKSPACE_GRAPH_INVALID',
      );
      expect(cycle.reason).toBe('cycle');
      expect((await api('DELETE', `${url}/${a}/${b}`)).statusCode).toBe(204);
      expect((await api('DELETE', `${url}/${a}/${b}`)).statusCode).toBe(404);
    });
  });

  describe('readiness', () => {
    it('reports members without a runnable action and refuses to start until they are configured', async () => {
      const workspace = await createWorkspace();
      const projectId = await helper.addProject('lonely');
      const configuredProject = await helper.addProject('ready');
      const actionId = await helper.addAction(
        configuredProject,
        'svc',
        helper.serviceScript('ready'),
      );
      const bare = (
        await api('POST', `/api/v1/workspaces/${workspace.id}/members`, { projectId })
      ).json().data as WorkspaceMemberDto;
      const configured = (
        await api('POST', `/api/v1/workspaces/${workspace.id}/members`, {
          projectId: configuredProject,
          actionId,
        })
      ).json().data as WorkspaceMemberDto;

      const readiness = (await api('GET', `/api/v1/workspaces/${workspace.id}/readiness`)).json()
        .data as WorkspaceReadinessDto;
      expect(readiness.ready).toBe(false);
      expect(readiness.issues).toEqual([{ memberId: bare.id, projectId, code: 'no_action' }]);
      expect(readiness.members.find((entry) => entry.memberId === configured.id)?.ready).toBe(true);

      const refused = expectApiError(
        await api('POST', `/api/v1/workspaces/${workspace.id}/start`),
        409,
        'CONFLICT',
        'WORKSPACE_NOT_READY',
      );
      expect(refused.issues).toEqual([{ memberId: bare.id, projectId, code: 'no_action' }]);
      // Nothing was started.
      expect((await api('GET', '/api/v1/executions')).json().data).toEqual([]);

      const run = await startRun(workspace.id, { settleMs: 400, skipUnconfigured: true });
      const done = await waitForRun(workspace.id, run.id);
      expect(done.members.find((entry) => entry.memberId === bare.id)?.state).toBe('skipped');
      expect(done.members.find((entry) => entry.memberId === configured.id)?.state).toBe('running');
    });
  });

  describe('start and stop', () => {
    it('starts a five service diamond: answers 202 at once, dependencies before dependents, states readable within a second', async () => {
      const { workspace, names, memberId, nameOf } = await buildStack({ env: true });

      const startedAt = Date.now();
      const response = await api('POST', `/api/v1/workspaces/${workspace.id}/start`, {
        settleMs: 800,
      });
      const answeredIn = Date.now() - startedAt;
      expect(response.statusCode).toBe(202);
      const first = response.json().data as WorkspaceRunDto;
      expect(first).toMatchObject({ workspaceId: workspace.id, operation: 'start' });
      expect(first.status).toBe('in_progress');
      expect(first.members).toHaveLength(5);
      expect(first.members.map((entry) => entry.layer).sort()).toEqual([0, 0, 1, 1, 2]);
      // The call never waits for the services: with an 800 ms settle per layer the full start
      // needs well over two seconds, but the answer arrives long before.
      expect(answeredIn).toBeLessThan(1000);

      // Each member's state can be read within a second of the call.
      const status = (await api('GET', `/api/v1/workspaces/${workspace.id}/status`)).json()
        .data as WorkspaceStatusDto;
      expect(status.activeRunId).toBe(first.id);
      expect(status.members).toHaveLength(5);
      for (const member of status.members) {
        expect(['idle', 'starting', 'running']).toContain(member.state);
      }
      await waitUntil(
        async () =>
          (await getRun(workspace.id, first.id)).members.some((m) => m.state !== 'pending'),
        1000,
        'a member state change within 1 s',
      );
      expect((await getRun(workspace.id, first.id)).status).toBe('in_progress');

      const done = await waitForRun(workspace.id, first.id);
      expect(done.status).toBe('completed');
      expect(Object.values(stateByName(done, nameOf)).every((state) => state === 'running')).toBe(
        true,
      );
      expect(done.members.map((entry) => entry.layer).sort()).toEqual([0, 0, 1, 1, 2]);

      // Order proven from the outside: a service exits 9 if a dependency had not started yet, and
      // the markers carry real start times.
      const markers = Object.fromEntries(
        await Promise.all(names.map(async (name) => [name, await helper.marker(name)] as const)),
      );
      for (const name of names) expect(markers[name], name).not.toBeNull();
      const at = (name: ServiceName) => markers[name]?.at ?? 0;
      expect(at('db')).toBeLessThanOrEqual(at('api'));
      expect(at('db')).toBeLessThanOrEqual(at('worker'));
      expect(at('api')).toBeLessThanOrEqual(at('web'));
      expect(at('worker')).toBeLessThanOrEqual(at('web'));
      // The member env override reached the process.
      expect(markers.db?.greeting).toBe('hello-from-db');
      expect(markers.api?.greeting).toBeNull();

      // Execution start times agree with the markers.
      const executionStart = async (name: ServiceName): Promise<number> => {
        const member = done.members.find((entry) => entry.memberId === memberId(name));
        const execution = (await api('GET', `/api/v1/executions/${member?.executionId}`)).json()
          .data as ExecutionDto;
        expect(execution.state).toBe('running');
        return execution.startedAt ?? 0;
      };
      expect(await executionStart('db')).toBeLessThanOrEqual(await executionStart('api'));
      expect(await executionStart('api')).toBeLessThanOrEqual(await executionStart('web'));

      // Live status mirrors the real executions.
      const live = (await api('GET', `/api/v1/workspaces/${workspace.id}/status`)).json()
        .data as WorkspaceStatusDto;
      expect(live.activeRunId).toBeNull();
      for (const member of live.members) {
        expect(member).toMatchObject({ state: 'running', lastState: 'running' });
        expect(member.executionId).toBe(
          done.members.find((entry) => entry.memberId === member.memberId)?.executionId,
        );
      }
      expect(JSON.stringify([first, done, live])).not.toContain('hello-from-db');
    });

    it('blocks the dependents of a failed member while independent members still start', async () => {
      const { workspace, names, memberId, nameOf, actionIds } = await buildStack({
        failing: ['db'],
      });
      const run = await startRun(workspace.id);
      const done = await waitForRun(workspace.id, run.id);
      expect(done.status).toBe('partial');
      expect(stateByName(done, nameOf)).toEqual({
        db: 'failed',
        cache: 'running',
        api: 'blocked',
        worker: 'blocked',
        web: 'blocked',
      });
      const byName = (name: ServiceName) =>
        done.members.find((entry) => entry.memberId === memberId(name));
      expect(byName('db')?.reason).toEqual(expect.any(String));
      expect(byName('api')?.blockedBy).toEqual([memberId('db')]);
      expect(byName('web')?.blockedBy).toContain(memberId('db'));
      expect(byName('web')?.executionId).toBeNull();

      // Blocked members were never started: no execution, no marker.
      for (const name of ['api', 'worker', 'web'] as const) {
        const executions = (
          await api('GET', `/api/v1/executions?actionId=${actionIds[name]}`)
        ).json().data as ExecutionDto[];
        expect(executions).toEqual([]);
        expect(await helper.marker(name)).toBeNull();
      }
      expect(await helper.marker('cache')).not.toBeNull();
      expect(names).toHaveLength(5);

      const status = (await api('GET', `/api/v1/workspaces/${workspace.id}/status`)).json()
        .data as WorkspaceStatusDto;
      const live = Object.fromEntries(status.members.map((m) => [nameOf.get(m.memberId), m]));
      expect(live.cache).toMatchObject({ state: 'running' });
      expect(live.db).toMatchObject({ state: 'idle', lastState: 'failed' });
      expect(live.web).toMatchObject({ state: 'idle', lastState: null });
    });

    it('stops members in reverse dependency order and ends every process', async () => {
      const { workspace, names, memberId, nameOf } = await buildStack();
      const events: RealtimeEnvelope[] = [];
      fixture.server.realtimeHub.subscribe(`workspace:${workspace.id}`, (event) =>
        events.push(event),
      );
      const started = await waitForRun(workspace.id, (await startRun(workspace.id)).id);
      expect(started.status).toBe('completed');
      const pids = await Promise.all(
        names.map(async (name) => (await helper.marker(name))?.pid ?? 0),
      );
      expect(pids.every((pid) => pid > 0 && isAlive(pid))).toBe(true);

      const response = await api('POST', `/api/v1/workspaces/${workspace.id}/stop`);
      expect(response.statusCode).toBe(202);
      const stopRun = response.json().data as WorkspaceRunDto;
      expect(stopRun).toMatchObject({ operation: 'stop', status: 'in_progress' });
      const done = await waitForRun(workspace.id, stopRun.id);
      expect(done.status).toBe('completed');
      expect(Object.values(stateByName(done, nameOf)).every((state) => state === 'stopped')).toBe(
        true,
      );

      // Order in which members first showed up as stopped in the snapshots of this stop run.
      const order: string[] = [];
      for (const event of events) {
        // Only the snapshots (`workspace.run`) carry the whole run; the deltas carry one node.
        if (event.type !== 'workspace.run') continue;
        const run = (event.data as { run: WorkspaceRunDto }).run;
        if (run.id !== stopRun.id) continue;
        for (const member of run.members) {
          if (member.state === 'stopped' && !order.includes(member.memberId)) {
            order.push(member.memberId);
          }
        }
      }
      expect(order).toHaveLength(5);
      const index = (name: ServiceName) => order.indexOf(memberId(name));
      expect(index('web')).toBeLessThan(index('api'));
      expect(index('web')).toBeLessThan(index('worker'));
      expect(index('api')).toBeLessThan(index('db'));
      expect(index('worker')).toBeLessThan(index('db'));

      await waitUntil(() => pids.every((pid) => !isAlive(pid)), 10_000, 'processes to end');
      const status = (await api('GET', `/api/v1/workspaces/${workspace.id}/status`)).json()
        .data as WorkspaceStatusDto;
      expect(status.members.every((member) => member.state === 'idle')).toBe(true);
      expect(status.members.every((member) => member.lastState === 'cancelled')).toBe(true);

      const runs = (await api('GET', `/api/v1/workspaces/${workspace.id}/runs`)).json()
        .data as WorkspaceRunDto[];
      expect(runs.map((run) => run.operation)).toEqual(['stop', 'start']);
      const onlyStarts = (
        await api('GET', `/api/v1/workspaces/${workspace.id}/runs?operation=start`)
      ).json().data as WorkspaceRunDto[];
      expect(onlyStarts.map((run) => run.operation)).toEqual(['start']);
    });

    it('answers 409 to a second start or a delete while a run is in progress, then allows both', async () => {
      const { workspace } = await buildStack();
      const first = await startRun(workspace.id, { settleMs: 1500 });
      expect(first.status).toBe('in_progress');

      const busy = expectApiError(
        await api('POST', `/api/v1/workspaces/${workspace.id}/start`),
        409,
        'CONFLICT',
        'WORKSPACE_BUSY',
      );
      expect(busy).toMatchObject({ runId: first.id, operation: 'start' });
      expectApiError(
        await api('DELETE', `/api/v1/workspaces/${workspace.id}`),
        409,
        'CONFLICT',
        'WORKSPACE_BUSY',
      );
      expect((await api('GET', `/api/v1/workspaces/${workspace.id}`)).statusCode).toBe(200);

      // Stopping cancels the start in progress, then stops what already runs.
      const stop = (await api('POST', `/api/v1/workspaces/${workspace.id}/stop`)).json()
        .data as WorkspaceRunDto;
      expect(stop.operation).toBe('stop');
      expectApiError(
        await api('POST', `/api/v1/workspaces/${workspace.id}/stop`),
        409,
        'CONFLICT',
        'WORKSPACE_BUSY',
      );
      expect((await waitForRun(workspace.id, first.id)).status).toBe('cancelled');
      await waitForRun(workspace.id, stop.id);

      const again = await startRun(workspace.id);
      await waitForRun(workspace.id, again.id);
      const stopAgain = (await api('POST', `/api/v1/workspaces/${workspace.id}/stop`)).json()
        .data as WorkspaceRunDto;
      await waitForRun(workspace.id, stopAgain.id);
      expect((await api('DELETE', `/api/v1/workspaces/${workspace.id}`)).statusCode).toBe(204);
    });

    it('deleting a workspace leaves projects, actions and executions untouched', async () => {
      const { workspace, projectIds, actionIds, memberId, names } = await buildStack();
      const run = await waitForRun(workspace.id, (await startRun(workspace.id)).id);
      const executionIds = run.members.map((member) => member.executionId as string);
      expect(executionIds.every(Boolean)).toBe(true);

      expect((await api('DELETE', `/api/v1/workspaces/${workspace.id}`)).statusCode).toBe(204);
      expectApiError(
        await api('GET', `/api/v1/workspaces/${workspace.id}/status`),
        404,
        'NOT_FOUND',
        'WORKSPACE_NOT_FOUND',
      );
      expectApiError(
        await api('GET', `/api/v1/workspaces/${workspace.id}/runs/${run.id}`),
        404,
        'NOT_FOUND',
        'WORKSPACE_NOT_FOUND',
      );
      for (const name of names) {
        expect((await api('GET', `/api/v1/projects/${projectIds[name]}`)).statusCode).toBe(200);
        const actions = (await api('GET', `/api/v1/projects/${projectIds[name]}/actions`)).json()
          .data as { id: string }[];
        expect(actions.map((action) => action.id)).toEqual([actionIds[name]]);
      }
      for (const executionId of executionIds) {
        const execution = await api('GET', `/api/v1/executions/${executionId}`);
        expect(execution.statusCode).toBe(200);
        // The record is gone but what it started keeps running until someone stops it.
        expect(execution.json().data.state).toBe('running');
      }
      expect(memberId('db')).toBe('m-db');
      for (const executionId of executionIds) {
        expect((await api('POST', `/api/v1/executions/${executionId}/cancel`)).statusCode).toBe(
          200,
        );
      }
    });

    it('answers 404 for unknown workspaces and for runs of other workspaces', async () => {
      const a = await createWorkspace('A');
      const b = await createWorkspace('B');
      for (const [method, url] of [
        ['POST', '/api/v1/workspaces/missing/start'],
        ['POST', '/api/v1/workspaces/missing/stop'],
        ['GET', '/api/v1/workspaces/missing/status'],
        ['GET', '/api/v1/workspaces/missing/graph'],
        ['GET', '/api/v1/workspaces/missing/readiness'],
        ['GET', '/api/v1/workspaces/missing/runs'],
      ] as const) {
        expectApiError(await api(method, url), 404, 'NOT_FOUND', 'WORKSPACE_NOT_FOUND');
      }
      expectApiError(
        await api('GET', `/api/v1/workspaces/${a.id}/runs/nope`),
        404,
        'NOT_FOUND',
        'WORKSPACE_RUN_NOT_FOUND',
      );
      const run = (await api('POST', `/api/v1/workspaces/${a.id}/stop`)).json()
        .data as WorkspaceRunDto;
      await waitForRun(a.id, run.id);
      expectApiError(
        await api('GET', `/api/v1/workspaces/${b.id}/runs/${run.id}`),
        404,
        'NOT_FOUND',
        'WORKSPACE_RUN_NOT_FOUND',
      );
      // Start options are validated.
      expect(
        (await api('POST', `/api/v1/workspaces/${a.id}/start`, { settleMs: -5 })).statusCode,
      ).toBe(400);
    });
  });

  describe('after a backend restart', () => {
    it('derives member status from the real executions, not from runs held in memory', async () => {
      const { workspace, nameOf } = await buildStack();
      const run = await waitForRun(workspace.id, (await startRun(workspace.id)).id);
      expect(run.status).toBe('completed');
      const before = (await api('GET', `/api/v1/workspaces/${workspace.id}/status`)).json()
        .data as WorkspaceStatusDto;
      expect(before.members.every((member) => member.state === 'running')).toBe(true);

      // A second backend on the same database: it recovers executions left "running".
      const second = await fixture.reopen();
      const status = (await second.api('GET', `/api/v1/workspaces/${workspace.id}/status`)).json()
        .data as WorkspaceStatusDto;
      expect(status.activeRunId).toBeNull();
      expect(status.members).toHaveLength(5);
      for (const member of status.members) {
        expect(member.state, nameOf.get(member.memberId)).toBe('idle');
        expect(member.lastState).toBe('failed');
      }
      // The graph, the members and the finished runs are persisted (docs/design/15, Q6).
      const detail = await second.api('GET', `/api/v1/workspaces/${workspace.id}`);
      expect(detail.json().data.members).toHaveLength(5);
      const runs = (await second.api('GET', `/api/v1/workspaces/${workspace.id}/runs`)).json()
        .data as WorkspaceRunDto[];
      expect(runs.map((entry) => [entry.id, entry.status])).toEqual([[run.id, 'completed']]);
      const reread = (
        await second.api('GET', `/api/v1/workspaces/${workspace.id}/runs/${run.id}`)
      ).json().data as WorkspaceRunDto;
      expect(reread.members.map((member) => member.state).sort()).toEqual(
        run.members.map((member) => member.state).sort(),
      );
      expectApiError(
        await second.api('GET', `/api/v1/workspaces/${workspace.id}/runs/nope`),
        404,
        'NOT_FOUND',
        'WORKSPACE_RUN_NOT_FOUND',
      );
    });
  });

  describe('a backend restart in the middle of a run (FB-D6)', () => {
    it('closes the saved run as interrupted and keeps what was recorded about each member', async () => {
      const workspace = await createWorkspace();
      const project = await helper.addProject('svc-hang');
      const quick = await helper.addAction(project, 'quick', helper.serviceScript('quick'));
      // Waits to be "succeeded" and never exits: the run stays in progress.
      const hang = await helper.addAction(project, 'hang', 'setInterval(()=>{},1000)');
      const late = await helper.addAction(project, 'late', helper.serviceScript('late', ['quick']));
      const put = await api('PUT', `/api/v1/workspaces/${workspace.id}/graph`, {
        members: [
          { id: 'm-quick', projectId: project, actionId: quick },
          { id: 'm-hang', projectId: project, actionId: hang, readiness: 'succeeded' },
          { id: 'm-late', projectId: project, actionId: late },
        ],
        dependencies: [
          { memberId: 'm-hang', dependsOnMemberId: 'm-quick' },
          { memberId: 'm-late', dependsOnMemberId: 'm-hang' },
        ],
      });
      expect(put.statusCode, put.body).toBe(200);

      const run = await startRun(workspace.id);
      await waitUntil(
        async () => {
          const current = await getRun(workspace.id, run.id);
          const stateOf = (id: string) => current.members.find((m) => m.memberId === id)?.state;
          return stateOf('m-quick') === 'running' && stateOf('m-hang') === 'running'
            ? current
            : undefined;
        },
        20_000,
        'the first two members to be up',
      );
      // The run is written to the database in batches of 250 ms.
      await new Promise((resolve) => setTimeout(resolve, 800));

      const second = await fixture.reopen();
      const runs = (await second.api('GET', `/api/v1/workspaces/${workspace.id}/runs`)).json()
        .data as WorkspaceRunDto[];
      expect(runs.map((entry) => entry.id)).toEqual([run.id]);
      expect(runs[0]?.status).toBe('failed');
      const reread = (
        await second.api('GET', `/api/v1/workspaces/${workspace.id}/runs/${run.id}`)
      ).json().data as WorkspaceRunDto;
      const byId = new Map(reread.members.map((member) => [member.memberId, member]));
      // The waiting node never started; the one that had begun keeps what happened.
      expect(byId.get('m-late')?.state).toBe('skipped');
      expect(byId.get('m-late')?.reasonCode).toBe('interrupted');
      expect(byId.get('m-hang')?.reasonCode).toBe('interrupted');
      // No second start is possible from a run that is over: a new one can begin at once.
      const status = (await second.api('GET', `/api/v1/workspaces/${workspace.id}/status`)).json()
        .data as WorkspaceStatusDto;
      expect(status.activeRunId).toBeNull();
    });
  });

  describe('DAG contract (docs/design/15-workspace-dag.md)', () => {
    async function twoMembers() {
      const workspace = await createWorkspace();
      const ids: string[] = [];
      for (const name of ['p1', 'p2']) {
        const projectId = await helper.addProject(name);
        const response = await api('POST', `/api/v1/workspaces/${workspace.id}/members`, {
          projectId,
        });
        ids.push(response.json().data.id as string);
      }
      return { workspace, a: ids[0] as string, b: ids[1] as string };
    }

    it('returns the legacy defaults for a workspace, member and edge that set nothing', async () => {
      const { workspace, a, b } = await twoMembers();
      await api('POST', `/api/v1/workspaces/${workspace.id}/dependencies`, {
        memberId: b,
        dependsOnMemberId: a,
      });

      const detail = (await api('GET', `/api/v1/workspaces/${workspace.id}`)).json()
        .data as WorkspaceDetailDto;

      expect(detail.workspace).toMatchObject({
        maxConcurrency: null,
        failurePolicy: 'continue',
      });
      expect(detail.members[0]).toMatchObject({
        label: null,
        timeoutMs: null,
        retry: null,
        onError: 'fail',
        enabled: true,
        position: null,
      });
      expect(detail.dependencies).toMatchObject([{ condition: 'on_ready' }]);
      const graph = (await api('GET', `/api/v1/workspaces/${workspace.id}/graph`)).json()
        .data as WorkspaceGraphDto;
      expect(graph.criticalPath).toEqual([a, b]);
      expect(graph.dependencies).toEqual([
        { memberId: b, dependsOnMemberId: a, condition: 'on_ready' },
      ]);
    });

    it('stores node policy and edge conditions and rejects invalid ones', async () => {
      const { workspace, a, b } = await twoMembers();
      const retry = { maxAttempts: 3, backoff: { kind: 'exponential', delayMs: 500 } };

      const patched = await api('PATCH', `/api/v1/workspaces/${workspace.id}/members/${a}`, {
        label: 'Database',
        timeoutMs: 60_000,
        retry,
        onError: 'continue',
        enabled: false,
        position: { x: 10, y: 20.5 },
      });
      expect(patched.statusCode, patched.body).toBe(200);
      expect(patched.json().data).toMatchObject({
        label: 'Database',
        timeoutMs: 60_000,
        retry,
        onError: 'continue',
        enabled: false,
        position: { x: 10, y: 20.5 },
      });
      expectApiError(
        await api('PATCH', `/api/v1/workspaces/${workspace.id}/members/${a}`, {
          retry: { maxAttempts: 0 },
        }),
        400,
        'VALIDATION_FAILED',
      );

      const url = `/api/v1/workspaces/${workspace.id}/dependencies`;
      const added = await api('POST', url, {
        memberId: b,
        dependsOnMemberId: a,
        condition: 'on_success',
      });
      expect(added.json().data).toMatchObject({ condition: 'on_success' });
      const changed = await api('PATCH', `${url}/${b}/${a}`, { condition: 'on_complete' });
      expect(changed.statusCode, changed.body).toBe(200);
      expect(changed.json().data).toMatchObject({ condition: 'on_complete' });
      expectApiError(
        await api('PATCH', `${url}/${b}/${a}`, { condition: 'sometimes' }),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('PATCH', `${url}/${a}/${b}`, { condition: 'on_success' }),
        404,
        'NOT_FOUND',
      );
    });

    it('refuses a stale baseRevision with 409 and saves settings with the current one', async () => {
      const { workspace, a, b } = await twoMembers();
      const current = (await api('GET', `/api/v1/workspaces/${workspace.id}`)).json()
        .data as WorkspaceDetailDto;
      const revision = current.workspace.graphRevision;
      const members = current.members.map((member) => ({
        id: member.id,
        projectId: member.projectId,
      }));
      const url = `/api/v1/workspaces/${workspace.id}/graph`;
      const body = { members, dependencies: [{ memberId: b, dependsOnMemberId: a }] };

      const stale = expectApiError(
        await api('PUT', url, { ...body, baseRevision: revision - 1 }),
        409,
        'CONFLICT',
        'WORKSPACE_GRAPH_STALE',
      );
      expect(stale).toMatchObject({ baseRevision: revision - 1, currentRevision: revision });
      expect(
        ((await api('GET', `/api/v1/workspaces/${workspace.id}`)).json().data as WorkspaceDetailDto)
          .dependencies,
      ).toEqual([]);

      const saved = await api('PUT', url, {
        ...body,
        settings: { maxConcurrency: 2, failurePolicy: 'fail_fast' },
        baseRevision: revision,
      });
      expect(saved.statusCode, saved.body).toBe(200);
      expect((saved.json().data as WorkspaceDetailDto).workspace).toMatchObject({
        maxConcurrency: 2,
        failurePolicy: 'fail_fast',
        graphRevision: revision + 1,
      });
    });

    it('validates a proposed graph without saving it', async () => {
      const { workspace, a, b } = await twoMembers();
      const detail = (await api('GET', `/api/v1/workspaces/${workspace.id}`)).json()
        .data as WorkspaceDetailDto;
      const proposal = detail.members.map((member) => ({
        id: member.id,
        projectId: member.projectId,
      }));
      const url = `/api/v1/workspaces/${workspace.id}/graph/validate`;

      const ok = await api('POST', url, {
        members: proposal,
        dependencies: [{ memberId: b, dependsOnMemberId: a, condition: 'on_success' }],
      });
      expect(ok.statusCode, ok.body).toBe(200);
      expect(ok.json().data).toMatchObject({ valid: true, layers: [[a], [b]] });

      const bad = await api('POST', url, {
        members: proposal,
        dependencies: [
          { memberId: b, dependsOnMemberId: a },
          { memberId: a, dependsOnMemberId: b },
        ],
      });
      expect(bad.statusCode, bad.body).toBe(200);
      const data = bad.json().data as {
        valid: boolean;
        issues: { code: string; cycle?: string[] }[];
      };
      expect(data.valid).toBe(false);
      expect(data.issues.find((issue) => issue.code === 'cycle')?.cycle).toHaveLength(3);
      // Nothing was saved.
      expect(
        ((await api('GET', `/api/v1/workspaces/${workspace.id}`)).json().data as WorkspaceDetailDto)
          .dependencies,
      ).toEqual([]);
      expectApiError(
        await api('POST', '/api/v1/workspaces/nope/graph/validate', {
          members: [],
          dependencies: [],
        }),
        404,
        'NOT_FOUND',
        'WORKSPACE_NOT_FOUND',
      );
    });

    it('locks the graph with 409 while a run is in progress', async () => {
      const { workspace, memberId } = await buildStack();
      const run = await startRun(workspace.id, { settleMs: 1500 });
      const base = `/api/v1/workspaces/${workspace.id}`;

      for (const response of [
        await api('PATCH', `${base}/members/${memberId('db')}`, { enabled: false }),
        await api('POST', `${base}/dependencies`, {
          memberId: memberId('db'),
          dependsOnMemberId: memberId('cache'),
        }),
        await api('PATCH', `${base}/dependencies/${memberId('api')}/${memberId('db')}`, {
          condition: 'on_success',
        }),
        await api('DELETE', `${base}/members/${memberId('web')}`),
        await api('PATCH', base, { maxConcurrency: 2 }),
      ]) {
        expectApiError(response, 409, 'CONFLICT', 'WORKSPACE_BUSY');
      }
      // A name is not part of the graph.
      expect((await api('PATCH', base, { description: 'busy but fine' })).statusCode).toBe(200);

      const stop = (await api('POST', `${base}/stop`)).json().data as WorkspaceRunDto;
      await waitForRun(workspace.id, run.id);
      await waitForRun(workspace.id, stop.id);
      expect(
        (await api('PATCH', `${base}/members/${memberId('db')}`, { enabled: false })).statusCode,
      ).toBe(200);
    });

    it('starts and stops a scope: only its members are in the run, the others are left alone', async () => {
      const { workspace, memberId } = await buildStack();
      const base = `/api/v1/workspaces/${workspace.id}`;
      const started = await api('POST', `${base}/start`, {
        settleMs: 300,
        scope: { memberIds: [memberId('api')], withDependencies: true },
      });
      expect(started.statusCode, started.body).toBe(202);
      const run = started.json().data as WorkspaceRunDto;
      expect(run.scope).toMatchObject({ memberIds: [memberId('api')], withDependencies: true });
      expect(run.members.map((member) => member.memberId).sort()).toEqual(['m-api', 'm-db']);
      const done = await waitForRun(workspace.id, run.id);
      expect(done.status).toBe('completed');
      expect(await helper.marker('cache')).toBeNull();
      expect(await helper.marker('web')).toBeNull();

      const stop = await api('POST', `${base}/stop`, { scope: { memberIds: [memberId('api')] } });
      expect(stop.statusCode, stop.body).toBe(202);
      const stopped = await waitForRun(workspace.id, (stop.json().data as WorkspaceRunDto).id);
      expect(stopped.members.map((member) => member.memberId)).toEqual(['m-api']);
      const status = (await api('GET', `${base}/status`)).json().data as WorkspaceStatusDto;
      const live = Object.fromEntries(status.members.map((member) => [member.memberId, member]));
      expect(live['m-api']?.state).toBe('idle');
      expect(live['m-db']?.state).toBe('running');
    });

    it('rejects an invalid scope and unknown members', async () => {
      const { workspace } = await buildStack();
      const base = `/api/v1/workspaces/${workspace.id}`;
      expect((await api('POST', `${base}/start`, { scope: { memberIds: [] } })).statusCode).toBe(
        400,
      );
      const unknown = await api('POST', `${base}/start`, { scope: { memberIds: ['m-nope'] } });
      expect(unknown.statusCode, unknown.body).toBe(404);
    });

    it('cancels a run in progress without stopping what it already started', async () => {
      const { workspace } = await buildStack();
      const base = `/api/v1/workspaces/${workspace.id}`;
      const run = await startRun(workspace.id, { settleMs: 1500 });
      await waitUntil(
        async () => (await getRun(workspace.id, run.id)).members.some((m) => m.state === 'running'),
        10_000,
        'a member to run',
      );
      const cancelled = await api('POST', `${base}/runs/${run.id}/cancel`, {});
      expect(cancelled.statusCode, cancelled.body).toBe(200);
      const done = await waitForRun(workspace.id, run.id);
      expect(done.status).toBe('cancelled');
      // Nothing is left half-way: every member is final or still running on its own.
      expect(done.members.every((m) => m.state !== 'pending' && m.state !== 'queued')).toBe(true);
      expectApiError(
        await api('POST', `${base}/runs/nope/cancel`, {}),
        404,
        'NOT_FOUND',
        'WORKSPACE_RUN_NOT_FOUND',
      );
    });

    it('reads a node with its attempts and refuses actions its state does not allow', async () => {
      const { workspace, memberId } = await buildStack();
      const base = `/api/v1/workspaces/${workspace.id}`;
      const run = await waitForRun(workspace.id, (await startRun(workspace.id)).id);
      expect(run.status).toBe('completed');

      const node = await api('GET', `${base}/runs/${run.id}/nodes/${memberId('db')}`);
      expect(node.statusCode, node.body).toBe(200);
      const detail = node.json().data as {
        runId: string;
        member: { memberId: string; state: string };
        attempts: { attempt: number; executionId: string | null }[];
        adHoc: unknown[];
      };
      expect(detail).toMatchObject({ runId: run.id, member: { memberId: 'm-db' } });
      expect(detail.attempts).toHaveLength(1);
      expect(detail.adHoc).toEqual([]);
      expectApiError(
        await api('GET', `${base}/runs/${run.id}/nodes/m-nope`),
        404,
        'NOT_FOUND',
        'WORKSPACE_MEMBER_NOT_FOUND',
      );

      // A running member cannot be skipped or marked as succeeded (it can only be cancelled).
      const refused = expectApiError(
        await api('POST', `${base}/runs/${run.id}/nodes/${memberId('db')}/actions`, {
          action: 'skip',
          reason: 'not needed',
        }),
        409,
        'CONFLICT',
        'WORKSPACE_NODE_ACTION_INVALID',
      );
      expect(refused).toMatchObject({ memberId: 'm-db', action: 'skip' });
      expect((await api('POST', `${base}/runs/${run.id}/nodes/m-db/actions`, {})).statusCode).toBe(
        400,
      );
    });

    it('retries the failed nodes of a finished run as a new run linked to it', async () => {
      const { workspace, memberId } = await buildStack({ failing: ['db'] });
      const base = `/api/v1/workspaces/${workspace.id}`;
      const first = await waitForRun(workspace.id, (await startRun(workspace.id)).id);
      expect(first.status).toBe('partial');
      expect(first.failurePolicy).toBe('continue');

      const retried = await api('POST', `${base}/runs/${first.id}/retry`, { mode: 'failed' });
      expect(retried.statusCode, retried.body).toBe(202);
      const second = retried.json().data as WorkspaceRunDto;
      expect(second.resumeOf).toBe(first.id);
      expect(second.id).not.toBe(first.id);
      const done = await waitForRun(workspace.id, second.id);
      // db still fails; cache was running and is carried, not started again.
      expect(done.members.find((m) => m.memberId === memberId('db'))?.state).toBe('failed');
      expect(done.members.find((m) => m.memberId === memberId('cache'))?.state).toBe('running');

      expect(
        (await api('POST', `${base}/runs/${first.id}/retry`, { mode: 'branch' })).statusCode,
      ).toBe(400);
      expectApiError(
        await api('POST', `${base}/runs/nope/retry`, { mode: 'all' }),
        404,
        'NOT_FOUND',
        'WORKSPACE_RUN_NOT_FOUND',
      );
    });

    it('lists runs with status, limit and before filters', async () => {
      const { workspace } = await buildStack();
      const base = `/api/v1/workspaces/${workspace.id}`;
      const run = await waitForRun(workspace.id, (await startRun(workspace.id)).id);
      const stop = (await api('POST', `${base}/stop`)).json().data as WorkspaceRunDto;
      await waitForRun(workspace.id, stop.id);

      const list = async (query: string) =>
        ((await api('GET', `${base}/runs${query}`)).json().data as WorkspaceRunDto[]).map(
          (entry) => entry.id,
        );
      expect(await list('')).toEqual([stop.id, run.id]);
      expect(await list('?limit=1')).toEqual([stop.id]);
      expect(await list('?status=completed&operation=start')).toEqual([run.id]);
      expect(await list(`?before=${stop.startedAt}`)).toEqual([run.id]);
      expect((await api('GET', `${base}/runs?limit=0`)).statusCode).toBe(400);
    });

    it('runs and stops a single member, with or without its neighbours', async () => {
      const { workspace, actionIds } = await buildStack();
      const base = `/api/v1/workspaces/${workspace.id}`;
      const started = await api('POST', `${base}/members/m-db/run`, {});
      expect(started.statusCode, started.body).toBe(202);
      const result = started.json().data as {
        run: WorkspaceRunDto | null;
        adHoc: unknown | null;
      };
      expect(result.adHoc).toBeNull();
      expect(result.run?.members.map((m) => m.memberId)).toEqual(['m-db']);
      await waitForRun(workspace.id, (result.run as WorkspaceRunDto).id);

      const stopped = await api('POST', `${base}/members/m-db/stop`, {});
      expect(stopped.statusCode, stopped.body).toBe(202);
      const stopRun = await waitForRun(workspace.id, (stopped.json().data as WorkspaceRunDto).id);
      expect(stopRun.members.find((m) => m.memberId === 'm-db')?.state).toBe('stopped');

      expectApiError(
        await api('POST', `${base}/members/m-nope/run`, {}),
        404,
        'NOT_FOUND',
        'WORKSPACE_MEMBER_NOT_FOUND',
      );
      expect(actionIds.db).toBeTruthy();
    });
  });
});
