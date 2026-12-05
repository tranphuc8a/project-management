import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DependencyCycleError, ExecutionScheduler } from '@dwp/core';
import { NodeProcessDriver } from '@dwp/host';
import {
  ExecutionsRepository,
  openDatabase,
  ProjectsRepository,
  WorkspacesRepository,
} from '@dwp/storage';
import { ExecutionRunner } from '../../src/executions/execution-runner';
import { LogStore } from '../../src/executions/log-store';
import { ExecutionService } from '../../src/executions/service';
import {
  WorkspaceBusyError,
  WorkspaceNotReadyError,
  WorkspacesService,
  type WorkspaceEvent,
  type WorkspaceExecutionPort,
  type WorkspaceRun,
} from '../../src/workspaces';

const SERVICE = 'setInterval(() => {}, 1000)';
const FAILS = 'process.exit(3)';
const ONE_SHOT = 'setTimeout(() => {}, 150)';
const SETTLE_MS = 250;

async function waitFor<T>(read: () => T | undefined | false, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

describe('WorkspacesService', { timeout: 30_000 }, () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let executions: ExecutionsRepository;
  let repository: WorkspacesRepository;
  let execution: ExecutionService;
  let workspaces: WorkspacesService;
  let events: { at: number; run: WorkspaceRun }[];
  let port: WorkspaceExecutionPort;
  let startCalls: { actionId: string; options: unknown }[];
  const ref: { current: WorkspacesService | undefined } = { current: undefined };

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-workspaces-'));
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    executions = new ExecutionsRepository(database);
    repository = new WorkspacesRepository(database);
    execution = new ExecutionService({
      projects,
      executions,
      runner: new ExecutionRunner(new NodeProcessDriver(), {
        gracePeriodMs: 100,
        batchIntervalMs: 10,
      }),
      logStore: new LogStore(join(directory, 'logs')),
      scheduler: new ExecutionScheduler({ maxConcurrent: 8 }),
      environment: () => ({ PATH: process.env.PATH ?? '' }),
      publish: (event) => ref.current?.handleExecutionEvent(event),
    });
    events = [];
    startCalls = [];
    port = {
      startAction: (actionId, options) => {
        startCalls.push({ actionId, options });
        return execution.startAction(actionId, options);
      },
      cancel: (id) => execution.cancel(id),
      get: (id) => execution.get(id),
      list: (options) => execution.list(options),
    };
    workspaces = new WorkspacesService({
      repository,
      projects,
      executions: port,
      settleMs: SETTLE_MS,
      pollIntervalMs: 10,
      publish: (event: WorkspaceEvent) => events.push({ at: Date.now(), run: event.run }),
    });
    ref.current = workspaces;
  });

  afterEach(async () => {
    await workspaces.close();
    await execution.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  /** A project with one runnable action; returns the ids. */
  async function unit(name: string, script: string | null) {
    const path = join(directory, name);
    await mkdir(path, { recursive: true });
    const project = projects.createProject({ name, path });
    const action =
      script === null
        ? null
        : projects.createAction({
            projectId: project.id,
            category: 'run',
            name: `${name}-run`,
            executable: process.execPath,
            args: ['-e', script],
            workingDirectory: path,
          });
    return { project, action };
  }

  /** Builds a workspace; `edges` are [member, dependsOn] by member name. */
  async function build(
    members: Record<string, string | null>,
    edges: [string, string][] = [],
    readiness: Record<string, 'running' | 'succeeded'> = {},
  ) {
    const workspace = workspaces.createWorkspace({ name: 'ws' });
    const ids = new Map<string, string>();
    const names = new Map<string, string>();
    for (const [name, script] of Object.entries(members)) {
      const { project, action } = await unit(name, script);
      const member = workspaces.addMember(workspace.id, {
        projectId: project.id,
        actionId: action?.id ?? null,
        readiness: readiness[name] ?? 'running',
      });
      ids.set(name, member.id);
      names.set(member.id, name);
    }
    for (const [from, to] of edges) {
      workspaces.addDependency(workspace.id, ids.get(from) as string, ids.get(to) as string);
    }
    const id = (name: string) => ids.get(name) as string;
    const state = (run: WorkspaceRun, name: string) =>
      run.members.find((member) => member.memberId === id(name))!;
    return { workspace, id, state, names };
  }

  const executionOf = (run: WorkspaceRun, memberId: string) =>
    execution.get(run.members.find((member) => member.memberId === memberId)!.executionId!)!;

  const FIVE = {
    members: { db: SERVICE, cache: SERVICE, api: SERVICE, worker: SERVICE, web: SERVICE },
    edges: [
      ['api', 'db'],
      ['api', 'cache'],
      ['worker', 'db'],
      ['web', 'api'],
    ] as [string, string][],
  };

  it('starts five services from one call: returns at once, dependencies first, independents together', async () => {
    const ws = await build(FIVE.members, FIVE.edges);
    const t0 = Date.now();
    const first = workspaces.start(ws.workspace.id);

    // Not blocking: the call returned while the services are still coming up.
    expect(first.status).toBe('in_progress');
    expect(first.operation).toBe('start');
    expect(first.members.map((member) => member.layer)).toEqual([0, 0, 1, 1, 2]);
    expect(first.members.some((member) => member.state === 'running')).toBe(false);

    // Every service's state is visible within a second of the call (SC-003).
    const firstRunning = await waitFor(() =>
      events.find((event) => event.run.members.some((member) => member.state === 'running')),
    );
    expect(firstRunning.at - t0).toBeLessThan(1000);
    expect(
      events.some((event) => event.run.members.every((member) => member.state !== 'pending')),
    ).toBe(false);

    const done = await workspaces.waitForRun(first.id);
    expect(done.status).toBe('completed');
    expect(done.members.map((member) => member.state)).toEqual(Array(5).fill('running'));

    // Dependencies started (and settled) before their dependents.
    for (const [dependent, dependency] of FIVE.edges) {
      const before = executionOf(done, ws.id(dependency));
      const after = executionOf(done, ws.id(dependent));
      expect(after.startedAt!).toBeGreaterThanOrEqual(before.startedAt! + SETTLE_MS);
    }
    // Independent members start together, not one after another.
    const layer0 = [executionOf(done, ws.id('db')), executionOf(done, ws.id('cache'))];
    expect(Math.abs(layer0[0]!.startedAt! - layer0[1]!.startedAt!)).toBeLessThan(SETTLE_MS);

    const status = workspaces.status(ws.workspace.id);
    expect(status.members.map((member) => member.state)).toEqual(Array(5).fill('running'));
    expect(status.activeRunId).toBeNull();

    const stopped = await workspaces.waitForRun(workspaces.stop(ws.workspace.id).id);
    expect(stopped.status).toBe('completed');
    expect(stopped.members.map((member) => member.state)).toEqual(Array(5).fill('stopped'));
  });

  it('stops in reverse dependency order: dependents are gone before their dependencies', async () => {
    const ws = await build(FIVE.members, FIVE.edges);
    await workspaces.waitForRun(workspaces.start(ws.workspace.id).id);
    const started = workspaces.latestRun(ws.workspace.id, 'start')!;

    const stop = await workspaces.waitForRun(workspaces.stop(ws.workspace.id).id);
    expect(stop.operation).toBe('stop');
    for (const [dependent, dependency] of FIVE.edges) {
      const dependentEnd = executionOf(started, ws.id(dependent)).endedAt!;
      const dependencyEnd = executionOf(started, ws.id(dependency)).endedAt!;
      expect(dependentEnd).toBeLessThanOrEqual(dependencyEnd);
    }
    // The start run's members followed their executions to `stopped`.
    expect(workspaces.getRun(started.id).members.map((member) => member.state)).toEqual(
      Array(5).fill('stopped'),
    );
    expect(workspaces.status(ws.workspace.id).members.map((member) => member.state)).toEqual(
      Array(5).fill('idle'),
    );
  });

  it('blocks the dependents of a failed dependency, keeps independent services running', async () => {
    const ws = await build(
      { db: FAILS, cache: SERVICE, api: SERVICE, worker: SERVICE, web: SERVICE, lonely: SERVICE },
      [
        ['api', 'db'],
        ['api', 'cache'],
        ['worker', 'cache'],
        ['web', 'api'],
      ],
    );
    // A generous settle window: a slow machine must not let the failing process look "ready".
    const run = await workspaces.waitForRun(
      workspaces.start(ws.workspace.id, { settleMs: 1200 }).id,
    );

    expect(run.status).toBe('partial');
    expect(ws.state(run, 'db')).toMatchObject({ state: 'failed' });
    expect(ws.state(run, 'db').reason).toContain('code 3');
    expect(ws.state(run, 'db')).toMatchObject({
      reasonCode: 'process_exit_code',
      reasonParams: { code: 3 },
    });
    expect(ws.state(run, 'api')).toMatchObject({
      state: 'blocked',
      blockedBy: [ws.id('db')],
      executionId: null,
    });
    expect(ws.state(run, 'web')).toMatchObject({
      state: 'blocked',
      blockedBy: [ws.id('db')],
      executionId: null,
    });
    expect(ws.state(run, 'api').reason).toContain('db');
    expect(ws.state(run, 'api')).toMatchObject({
      reasonCode: 'dependency_blocked',
      reasonParams: { names: 'db' },
    });
    // Independent of the failure: carried on, and not rolled back.
    for (const name of ['cache', 'worker', 'lonely']) {
      expect(ws.state(run, name).state).toBe('running');
      expect(executionOf(run, ws.id(name)).state).toBe('running');
    }
    // Blocked members never started anything.
    for (const name of ['api', 'web']) {
      const actionId = repository
        .listMembers(ws.workspace.id)
        .find((m) => m.id === ws.id(name))!.actionId!;
      expect(execution.list({ actionId })).toEqual([]);
    }

    const stop = await workspaces.waitForRun(workspaces.stop(ws.workspace.id).id);
    expect(ws.state(stop, 'cache').state).toBe('stopped');
    expect(ws.state(stop, 'db').state).toBe('skipped');
  });

  it('refuses to start when a member has no action, unless told to skip it', async () => {
    const ws = await build({ db: SERVICE, ghost: null, api: SERVICE }, [
      ['api', 'ghost'],
      ['ghost', 'db'],
    ]);
    const readiness = workspaces.readiness(ws.workspace.id);
    expect(readiness.ready).toBe(false);
    expect(readiness.issues).toEqual([
      { memberId: ws.id('ghost'), projectId: expect.any(String), code: 'no_action' },
    ]);
    expect(readiness.members.map((member) => member.ready)).toEqual([true, false, true]);

    let error: unknown;
    try {
      workspaces.start(ws.workspace.id);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(WorkspaceNotReadyError);
    expect(execution.list()).toEqual([]);

    const run = await workspaces.waitForRun(
      workspaces.start(ws.workspace.id, { skipUnconfigured: true }).id,
    );
    expect(ws.state(run, 'ghost').state).toBe('skipped');
    expect(ws.state(run, 'db').state).toBe('running');
    expect(ws.state(run, 'api').state).toBe('running');
  });

  it('waits for a one-shot dependency to succeed when its readiness is `succeeded`', async () => {
    const ws = await build({ migrate: ONE_SHOT, api: SERVICE }, [['api', 'migrate']], {
      migrate: 'succeeded',
    });
    const run = await workspaces.waitForRun(workspaces.start(ws.workspace.id).id);
    expect(run.status).toBe('completed');
    expect(ws.state(run, 'migrate').state).toBe('succeeded');
    expect(executionOf(run, ws.id('api')).startedAt!).toBeGreaterThanOrEqual(
      executionOf(run, ws.id('migrate')).endedAt!,
    );
  });

  it('a dependency that already finished successfully also counts as ready under `running`', async () => {
    const ws = await build({ setup: ONE_SHOT, api: SERVICE }, [['api', 'setup']]);
    // The settle window outlasts the one-shot, so only its success can make it ready.
    const run = await workspaces.waitForRun(
      workspaces.start(ws.workspace.id, { settleMs: 10_000 }).id,
    );
    expect(ws.state(run, 'api').state).toBe('running');
    expect(ws.state(run, 'setup').state).toBe('succeeded');
  });

  it('fails a dependency that never reaches the required readiness and blocks its dependents', async () => {
    const ws = await build({ db: SERVICE, api: SERVICE }, [['api', 'db']], { db: 'succeeded' });
    const run = await workspaces.waitForRun(
      workspaces.start(ws.workspace.id, { readyTimeoutMs: 500 }).id,
    );
    expect(ws.state(run, 'db')).toMatchObject({ state: 'failed' });
    expect(ws.state(run, 'db').reason).toContain('500 ms');
    expect(ws.state(run, 'db')).toMatchObject({
      reasonCode: 'finish_timeout',
      reasonParams: { ms: 500 },
    });
    expect(ws.state(run, 'api').state).toBe('blocked');
    // The service itself is not rolled back.
    expect(executionOf(run, ws.id('db')).state).toBe('running');
  });

  it('rejects a second start while one is in progress, and adopts running members afterwards', async () => {
    const ws = await build({ db: SERVICE, api: SERVICE }, [['api', 'db']]);
    const first = workspaces.start(ws.workspace.id);
    expect(() => workspaces.start(ws.workspace.id)).toThrow(WorkspaceBusyError);
    expect(workspaces.status(ws.workspace.id).activeRunId).toBe(first.id);
    const done = await workspaces.waitForRun(first.id);

    const again = await workspaces.waitForRun(workspaces.start(ws.workspace.id).id);
    expect(again.status).toBe('completed');
    expect(again.members.map((member) => member.executionId)).toEqual(
      done.members.map((member) => member.executionId),
    );
    expect(execution.list()).toHaveLength(2);
  });

  it('adopts an action the user already started instead of failing on the duplicate', async () => {
    const ws = await build({ db: SERVICE });
    const actionId = repository.listMembers(ws.workspace.id)[0]!.actionId!;
    const manual = execution.startAction(actionId);
    const run = await workspaces.waitForRun(workspaces.start(ws.workspace.id).id);
    expect(ws.state(run, 'db')).toMatchObject({ state: 'running', executionId: manual.id });
  });

  it('reports a member that dies after it was ready, without polling, and keeps the run summary', async () => {
    const ws = await build({ db: SERVICE, api: SERVICE }, [['api', 'db']]);
    const run = await workspaces.waitForRun(workspaces.start(ws.workspace.id).id);
    await execution.cancel(ws.state(run, 'db').executionId!);
    const live = workspaces.getRun(run.id);
    expect(ws.state(live, 'db').state).toBe('stopped');
    expect(ws.state(live, 'api').state).toBe('running');
    expect(live.status).toBe('completed');
  });

  it('passes workspace id and member environment overrides to the action start', async () => {
    const workspace = workspaces.createWorkspace({ name: 'envs' });
    const { project, action } = await unit('svc', SERVICE);
    workspaces.addMember(workspace.id, {
      projectId: project.id,
      actionId: action!.id,
      envOverrides: { MODE: 'ws' },
    });
    await workspaces.waitForRun(workspaces.start(workspace.id).id);
    expect(startCalls).toEqual([
      {
        actionId: action!.id,
        options: { workspaceId: workspace.id, envOverrides: { MODE: 'ws' } },
      },
    ]);
  });

  it('keeps stopping the rest when one member cannot be stopped, and reports it', async () => {
    const ws = await build({ db: SERVICE, api: SERVICE, web: SERVICE }, [
      ['api', 'db'],
      ['web', 'api'],
    ]);
    const started = await workspaces.waitForRun(workspaces.start(ws.workspace.id).id);
    const stuck = ws.state(started, 'api').executionId!;
    const realCancel = port.cancel;
    port.cancel = (id) => (id === stuck ? Promise.reject(new Error('refused')) : realCancel(id));

    const stop = await workspaces.waitForRun(workspaces.stop(ws.workspace.id).id);
    expect(stop.status).toBe('partial');
    expect(ws.state(stop, 'web').state).toBe('stopped');
    expect(ws.state(stop, 'api')).toMatchObject({ state: 'failed' });
    expect(ws.state(stop, 'api').reason).toContain('refused');
    expect(ws.state(stop, 'api').reasonCode).toBe('stop_failed');
    expect(ws.state(stop, 'db').state).toBe('stopped');
    expect(execution.get(stuck)!.state).toBe('running');
    port.cancel = realCancel;
  });

  it('stopping an idle workspace skips every member; a second concurrent stop is refused', async () => {
    const ws = await build({ db: SERVICE, api: SERVICE }, [['api', 'db']]);
    const stop = workspaces.stop(ws.workspace.id);
    expect(() => workspaces.stop(ws.workspace.id)).toThrow(WorkspaceBusyError);
    const done = await workspaces.waitForRun(stop.id);
    expect(done.status).toBe('completed');
    expect(done.members.map((member) => member.state)).toEqual(['skipped', 'skipped']);
  });

  it('stop cancels a start in progress: members not yet started are skipped', async () => {
    const ws = await build({ db: SERVICE, api: SERVICE, web: SERVICE }, [
      ['api', 'db'],
      ['web', 'api'],
    ]);
    const start = workspaces.start(ws.workspace.id);
    const stop = workspaces.stop(ws.workspace.id);
    const stopped = await workspaces.waitForRun(stop.id);
    const started = workspaces.getRun(start.id);

    expect(started.status).toBe('cancelled');
    expect(ws.state(started, 'web').state).toBe('skipped');
    expect(ws.state(started, 'api').state).toBe('skipped');
    expect(stopped.status).toBe('completed');
    for (const member of workspaces.status(ws.workspace.id).members) {
      expect(member.state).toBe('idle');
    }
  });

  it('refuses a second stop while the first one still waits for the start it cancelled', async () => {
    const ws = await build({ db: SERVICE, api: SERVICE }, [['api', 'db']]);
    const start = workspaces.start(ws.workspace.id);
    const stop = workspaces.stop(ws.workspace.id);
    // The start run is the older in-progress run; the stop run is the one that must be reported.
    expect(() => workspaces.stop(ws.workspace.id)).toThrow(
      expect.objectContaining({ runId: stop.id, operation: 'stop' }),
    );
    await workspaces.waitForRun(stop.id);
    expect(workspaces.getRun(start.id).status).toBe('cancelled');
  });

  it('publishes the initial snapshot of every start and stop run before any member changes', async () => {
    const ws = await build({ db: SERVICE });
    const start = workspaces.start(ws.workspace.id);
    expect(events[0]?.run).toEqual(start);
    expect(events[0]?.run.members.every((member) => member.state === 'pending')).toBe(true);
    await workspaces.waitForRun(start.id);
    const stop = workspaces.stop(ws.workspace.id);
    expect(events.find((event) => event.run.id === stop.id)?.run).toEqual(stop);
    await workspaces.waitForRun(stop.id);
  });

  it('deleting a workspace removes only the workspace: services keep running, records stay', async () => {
    const ws = await build({ db: SERVICE, api: SERVICE }, [['api', 'db']]);
    const run = await workspaces.waitForRun(workspaces.start(ws.workspace.id).id);
    const executionIds = run.members.map((member) => member.executionId!);

    expect(workspaces.deleteWorkspace(ws.workspace.id)).toBe(true);

    expect(workspaces.getWorkspace(ws.workspace.id)).toBeNull();
    for (const id of executionIds) expect(execution.get(id)!.state).toBe('running');
    expect(projects.listProjects()).toHaveLength(2);
    expect(executions.listExecutions()).toHaveLength(2);
    expect(() => workspaces.getRun(run.id)).toThrow();
  });

  it('refuses to delete a workspace while a run is in progress', async () => {
    const ws = await build({ db: SERVICE });
    const run = workspaces.start(ws.workspace.id);
    expect(() => workspaces.deleteWorkspace(ws.workspace.id)).toThrow(WorkspaceBusyError);
    await workspaces.waitForRun(run.id);
    expect(workspaces.deleteWorkspace(ws.workspace.id)).toBe(true);
  });

  it('validates dependencies through the core rules and exposes the graph layers', async () => {
    const ws = await build({ a: SERVICE, b: SERVICE, c: SERVICE }, [
      ['b', 'a'],
      ['c', 'b'],
    ]);
    expect(() => workspaces.addDependency(ws.workspace.id, ws.id('a'), ws.id('c'))).toThrow(
      DependencyCycleError,
    );
    const graph = workspaces.graph(ws.workspace.id);
    expect(graph.layers).toEqual([[ws.id('a')], [ws.id('b')], [ws.id('c')]]);
    expect(graph.startOrder).toEqual([ws.id('a'), ws.id('b'), ws.id('c')]);
    expect(graph.stopOrder).toEqual([ws.id('c'), ws.id('b'), ws.id('a')]);
  });

  it('an empty workspace completes at once', async () => {
    const workspace = workspaces.createWorkspace({ name: 'empty' });
    const run = await workspaces.waitForRun(workspaces.start(workspace.id).id);
    expect(run).toMatchObject({ status: 'completed', members: [] });
  });

  describe('DAG graph (docs/design/15-workspace-dag.md)', () => {
    it('exposes revision, critical path, edge conditions and a strong-edge stop order', async () => {
      const { workspace, id } = await build(
        { db: SERVICE, api: SERVICE, web: SERVICE, audit: SERVICE },
        [
          ['api', 'db'],
          ['web', 'api'],
        ],
      );
      workspaces.addDependency(workspace.id, id('audit'), id('web'), 'on_complete');

      const view = workspaces.graph(workspace.id);

      expect(view.revision).toBe(workspaces.getWorkspace(workspace.id)?.graphRevision);
      expect(view.criticalPath).toEqual([id('db'), id('api'), id('web'), id('audit')]);
      expect(view.dependencies).toContainEqual({
        memberId: id('audit'),
        dependsOnMemberId: id('web'),
        condition: 'on_complete',
      });
      expect(view.dependencies.filter((edge) => edge.condition === 'on_ready')).toHaveLength(2);
      // A handler edge does not decide the stop order: audit is not stopped before web.
      const order = view.stopOrder;
      expect(order.indexOf(id('web'))).toBeLessThan(order.indexOf(id('api')));
      expect(order.indexOf(id('api'))).toBeLessThan(order.indexOf(id('db')));
    });

    it('changes an edge condition and refuses a cycle whatever the condition', async () => {
      const { workspace, id } = await build({ db: SERVICE, api: SERVICE }, [['api', 'db']]);

      const changed = workspaces.setDependencyCondition(
        workspace.id,
        id('api'),
        id('db'),
        'on_success',
      );
      expect(changed?.condition).toBe('on_success');
      expect(
        workspaces.setDependencyCondition(workspace.id, id('db'), id('api'), 'on_success'),
      ).toBeNull();
      expect(() =>
        workspaces.addDependency(workspace.id, id('db'), id('api'), 'on_failure'),
      ).toThrow(DependencyCycleError);
    });

    it('locks the graph while a run is in progress and unlocks it afterwards', async () => {
      const { workspace, id } = await build({ db: ONE_SHOT, api: SERVICE }, [['api', 'db']], {
        db: 'succeeded',
      });
      const run = workspaces.start(workspace.id);

      expect(() => workspaces.addDependency(workspace.id, id('db'), id('api'))).toThrow(
        WorkspaceBusyError,
      );
      expect(() => workspaces.removeDependency(workspace.id, id('api'), id('db'))).toThrow(
        WorkspaceBusyError,
      );
      expect(() => workspaces.updateMember(id('api'), { enabled: false })).toThrow(
        WorkspaceBusyError,
      );
      expect(() => workspaces.removeMember(id('api'))).toThrow(WorkspaceBusyError);
      expect(() => workspaces.updateWorkspace(workspace.id, { maxConcurrency: 2 })).toThrow(
        WorkspaceBusyError,
      );
      // Renaming is not a graph change.
      expect(workspaces.updateWorkspace(workspace.id, { description: 'x' }).description).toBe('x');

      await workspaces.waitForRun(run.id);
      const stopped = workspaces.stop(workspace.id);
      await workspaces.waitForRun(stopped.id);

      expect(workspaces.updateMember(id('api'), { enabled: false }).enabled).toBe(false);
    });

    it('validateGraph lists every issue at once and warns without blocking', async () => {
      const { workspace, id } = await build({ db: SERVICE, api: SERVICE, web: null }, [
        ['api', 'db'],
      ]);
      const projectOf = (name: string) => repository.getMember(id(name))?.projectId as string;
      const members = ['db', 'api', 'web'].map((name) => ({
        id: id(name),
        projectId: projectOf(name),
      }));

      const ok = workspaces.validateGraph(workspace.id, {
        members,
        dependencies: [
          { memberId: id('api'), dependsOnMemberId: id('db'), condition: 'on_success' },
        ],
      });
      expect(ok.valid).toBe(true);
      expect(ok.layers).toEqual([[id('db'), id('web')], [id('api')]]);
      expect(ok.warnings).toEqual(
        expect.arrayContaining([
          { code: 'no_action', memberId: id('web') },
          expect.objectContaining({ code: 'edge_waits_for_exit', memberId: id('api') }),
        ]),
      );

      const bad = workspaces.validateGraph(workspace.id, {
        members: [...members, { id: 'ghost', projectId: 'missing-project' }],
        dependencies: [
          { memberId: id('api'), dependsOnMemberId: id('db') },
          { memberId: id('db'), dependsOnMemberId: id('api') },
          { memberId: id('web'), dependsOnMemberId: id('web') },
        ],
      });
      expect(bad.valid).toBe(false);
      expect(bad.layers).toEqual([]);
      const codes = bad.issues.map((issue) => issue.code);
      expect(codes).toEqual(
        expect.arrayContaining(['cycle', 'self_dependency', 'reference_invalid']),
      );
    });
  });
});
