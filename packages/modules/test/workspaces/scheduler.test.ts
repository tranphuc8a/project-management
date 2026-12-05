import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DuplicateStartError } from '@dwp/core';
import {
  ProjectsRepository,
  openDatabase,
  WorkspaceRunsRepository,
  WorkspacesRepository,
  type ExecutionRecord,
  type ExecutionStateValue,
} from '@dwp/storage';
import {
  WorkspaceNodeActionInvalidError,
  WorkspacesService,
  type WorkspaceAuditEntry,
  type WorkspaceDeltaEvent,
  type WorkspaceEvent,
  type WorkspaceExecutionPort,
  type WorkspaceRun,
  type WorkspaceRunMember,
} from '../../src/workspaces';

const SETTLE_MS = 100;
const ACTIVE: readonly ExecutionStateValue[] = ['queued', 'starting', 'running'];

/** An in-memory stand-in for the execution service: the test decides how every execution ends. */
class FakeExecutions implements WorkspaceExecutionPort {
  readonly records = new Map<string, ExecutionRecord>();
  readonly started: { actionId: string; id: string; at: number }[] = [];
  readonly cancelled: string[] = [];
  /** State a new execution starts in. */
  initial: ExecutionStateValue = 'running';
  sink: (record: ExecutionRecord) => void = () => undefined;
  private sequence = 0;

  startAction(actionId: string): ExecutionRecord {
    const active = [...this.records.values()].find(
      (record) => record.actionId === actionId && ACTIVE.includes(record.state),
    );
    if (active) throw new DuplicateStartError(actionId, active.id);
    this.sequence += 1;
    const record: ExecutionRecord = {
      id: `e${this.sequence}`,
      projectId: 'p',
      actionId,
      actionName: actionId,
      rerunOf: null,
      state: this.initial,
      attempt: 1,
      maxAttempts: 1,
      exitCode: null,
      signal: null,
      timeoutMs: null,
      command: { executable: 'x', args: [], cwd: '/', useShell: false },
      environment: {},
      queuedAt: Date.now(),
      startedAt: Date.now(),
      endedAt: null,
      durationMs: null,
    };
    this.records.set(record.id, record);
    this.started.push({ actionId, id: record.id, at: Date.now() });
    queueMicrotask(() => this.sink({ ...record }));
    return { ...record };
  }

  async cancel(id: string): Promise<ExecutionRecord> {
    this.cancelled.push(id);
    return this.set(id, 'cancelled');
  }

  get(id: string): ExecutionRecord | null {
    const record = this.records.get(id);
    return record ? { ...record } : null;
  }

  list(options: { actionId?: string; state?: ExecutionStateValue; limit?: number } = {}) {
    return [...this.records.values()]
      .filter(
        (record) =>
          (options.actionId === undefined || record.actionId === options.actionId) &&
          (options.state === undefined || record.state === options.state),
      )
      .reverse()
      .slice(0, options.limit ?? 50)
      .map((record) => ({ ...record }));
  }

  /** Moves an execution to a state and tells the service, like the real one would. */
  set(id: string, state: ExecutionStateValue, exitCode: number | null = null): ExecutionRecord {
    const record = this.records.get(id);
    if (!record) throw new Error(`no execution ${id}`);
    record.state = state;
    record.exitCode = exitCode;
    if (!ACTIVE.includes(state)) record.endedAt = Date.now();
    this.sink({ ...record });
    return { ...record };
  }

  latest(actionId: string): ExecutionRecord {
    const all = [...this.records.values()].filter((record) => record.actionId === actionId);
    return all[all.length - 1] as ExecutionRecord;
  }

  startsOf(actionId: string): number {
    return this.started.filter((entry) => entry.actionId === actionId).length;
  }
}

interface NodeSpec {
  retry?: { maxAttempts: number; backoff?: { kind: 'fixed' | 'exponential'; delayMs: number } };
  timeoutMs?: number;
  onError?: 'fail' | 'continue';
  enabled?: boolean;
  readiness?: 'running' | 'succeeded';
}

type Edge = [
  member: string,
  dependsOn: string,
  condition?: 'on_ready' | 'on_success' | 'on_complete' | 'on_failure',
];

describe('workspace run scheduler', () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let fake: FakeExecutions;
  let service: WorkspacesService;
  let runs: WorkspaceRunsRepository;
  let events: WorkspaceRun[];
  let deltas: WorkspaceDeltaEvent[];
  let audit: WorkspaceAuditEntry[];
  let projectId: string;
  let actions: Map<string, string>;
  let workspaceId: string;
  const services: WorkspacesService[] = [];

  function makeService(extra: Partial<ConstructorParameters<typeof WorkspacesService>[0]> = {}) {
    const created = new WorkspacesService({
      repository: new WorkspacesRepository(database),
      projects: new ProjectsRepository(database),
      executions: fake,
      runs,
      settleMs: SETTLE_MS,
      pollIntervalMs: 50,
      publish: (event: WorkspaceEvent) => events.push(event.run),
      publishDelta: (event) => deltas.push(event),
      audit: (entry) => audit.push(entry),
      ...extra,
    });
    services.push(created);
    return created;
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    directory = await mkdtemp(join(tmpdir(), 'dwp-scheduler-'));
    database = openDatabase(':memory:');
    runs = new WorkspaceRunsRepository(database);
    fake = new FakeExecutions();
    events = [];
    deltas = [];
    audit = [];
    actions = new Map();
    service = makeService();
    fake.sink = (record) => service.handleExecutionEvent({ type: 'state', execution: record });
    const project = new ProjectsRepository(database).createProject({
      name: 'proj',
      path: directory,
    });
    projectId = project.id;
  });

  afterEach(async () => {
    for (const created of services.splice(0)) await created.close();
    vi.useRealTimers();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  /** Builds a workspace of nodes (one action each) and edges, returns its id. */
  function build(
    nodes: Record<string, NodeSpec>,
    edges: Edge[] = [],
    settings: { maxConcurrency?: number | null; failurePolicy?: 'continue' | 'fail_fast' } = {},
    target: WorkspacesService = service,
  ): string {
    const projects = new ProjectsRepository(database);
    const workspace = target.createWorkspace({ name: `ws-${actions.size}-${Math.random()}` });
    const members = Object.entries(nodes).map(([name, spec]) => {
      const action = projects.createAction({
        projectId,
        category: 'run',
        name: `${name}-run`,
        executable: process.execPath,
        args: ['-e', '0'],
        workingDirectory: directory,
      });
      actions.set(name, action.id);
      return { id: name, projectId, actionId: action.id, ...spec };
    });
    target.replaceGraph(workspace.id, {
      members,
      dependencies: edges.map(([memberId, dependsOnMemberId, condition]) => ({
        memberId,
        dependsOnMemberId,
        ...(condition ? { condition } : {}),
      })),
      settings,
    });
    workspaceId = workspace.id;
    return workspace.id;
  }

  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  const member = (run: WorkspaceRun, name: string): WorkspaceRunMember =>
    run.members.find((entry) => entry.memberId === name) as WorkspaceRunMember;
  const live = (id: string, name: string) => member(service.getRun(id), name);
  const exec = (name: string) => fake.latest(actions.get(name) as string);

  /** Starts a run and lets it begin (the first evaluation happens a microtask later). */
  async function start(options: Parameters<WorkspacesService['start']>[1] = {}) {
    const run = service.start(workspaceId, options);
    await tick();
    return run;
  }

  describe('dependencies and the slot limit', () => {
    it('runs a 200 node graph in layers within maxConcurrency, driven by events and timers', async () => {
      const nodes: Record<string, NodeSpec> = {};
      const edges: Edge[] = [];
      const layers = 4;
      const width = 50;
      for (let layer = 0; layer < layers; layer += 1) {
        for (let index = 0; index < width; index += 1) {
          const name = `n${layer}_${index}`;
          nodes[name] = {};
          if (layer > 0) {
            edges.push([name, `n${layer - 1}_${index}`]);
            edges.push([name, `n${layer - 1}_${(index + 1) % width}`]);
          }
        }
      }
      build(nodes, edges, { maxConcurrency: 8 });

      // The number of members in their startup phase (started less than a settle window ago).
      let peak = 0;
      const realStart = fake.startAction.bind(fake);
      fake.startAction = (actionId) => {
        const now = Date.now();
        const settling = fake.started.filter((entry) => now - entry.at < SETTLE_MS).length + 1;
        peak = Math.max(peak, settling);
        return realStart(actionId);
      };

      const t0 = Date.now();
      const first = await start();
      expect(first.members).toHaveLength(200);
      await tick(10_000);

      const done = service.getRun(first.id);
      expect(done.status).toBe('completed');
      expect(done.summary).toMatchObject({ total: 200, active: 200, waiting: 0, failed: 0 });
      expect(done.members.every((entry) => entry.state === 'running')).toBe(true);
      expect(peak).toBeLessThanOrEqual(8);
      // 200 members through 8 slots of 100 ms each: about 2.5 s, never faster.
      expect(Date.now() - t0).toBe(10_000);
      const finishedAt = done.finishedAt as number;
      expect(finishedAt - t0).toBeGreaterThanOrEqual(2400);
      expect(finishedAt - t0).toBeLessThan(3500);
      // A dependency is ready (settled) before its dependents start.
      const startedAt = new Map(fake.started.map((entry) => [entry.actionId, entry.at]));
      for (const [name, dependsOn] of edges) {
        expect(startedAt.get(actions.get(name) as string) as number).toBeGreaterThanOrEqual(
          (startedAt.get(actions.get(dependsOn) as string) as number) + SETTLE_MS,
        );
      }
      // Batched announcements: far fewer than one snapshot per member change.
      expect(events.length).toBeLessThan(1500);
    });

    it('queues members that wait for a slot, and frees the slot once a service is ready', async () => {
      build({ a: {}, b: {}, c: {}, d: {} }, [], { maxConcurrency: 2 });
      const run = await start();
      let current = service.getRun(run.id);
      expect(current.members.map((entry) => entry.state)).toEqual([
        'running',
        'running',
        'queued',
        'queued',
      ]);
      expect(member(current, 'c')).toMatchObject({ reasonCode: 'slot_wait' });
      expect(current.summary).toMatchObject({ waiting: 2, active: 2 });
      expect(current.maxConcurrency).toBe(2);

      await tick(SETTLE_MS);
      current = service.getRun(run.id);
      expect(current.members.map((entry) => entry.state)).toEqual(Array(4).fill('running'));
      expect(member(current, 'c').reasonCode).toBeUndefined();
      await tick(SETTLE_MS);
      expect(service.getRun(run.id).status).toBe('completed');
    });

    it('does not announce `queued` while slots are free', async () => {
      build({ a: {}, b: {} }, [], { maxConcurrency: 4 });
      await start();
      await tick(SETTLE_MS * 2);
      expect(events.flatMap((run) => run.members).some((entry) => entry.state === 'queued')).toBe(
        false,
      );
    });

    it('applies the maxConcurrency of the request over the workspace setting', async () => {
      build({ a: {}, b: {} }, [], { maxConcurrency: 1 });
      const run = await start({ maxConcurrency: null });
      expect(run.maxConcurrency).toBeNull();
      expect(service.getRun(run.id).members.map((entry) => entry.state)).toEqual([
        'running',
        'running',
      ]);
    });
  });

  describe('retry, backoff and timeouts', () => {
    it('retries a failed attempt after the backoff and fails for good once the attempts are used', async () => {
      build(
        { db: { retry: { maxAttempts: 3, backoff: { kind: 'fixed', delayMs: 1000 } } }, api: {} },
        [['api', 'db']],
      );
      const run = await start();
      const t0 = Date.now();
      fake.set(exec('db').id, 'failed', 2);
      await tick();

      let db = live(run.id, 'db');
      expect(db).toMatchObject({
        state: 'retrying',
        attempt: 1,
        maxAttempts: 3,
        nextRetryAt: t0 + 1000,
        reasonCode: 'retry_scheduled',
        reasonParams: { attempt: 2, delayMs: 1000 },
      });
      expect(live(run.id, 'api').state).toBe('pending');

      await tick(999);
      expect(fake.startsOf(actions.get('db') as string)).toBe(1);
      await tick(1);
      db = live(run.id, 'db');
      expect(db).toMatchObject({ state: 'running', attempt: 2, nextRetryAt: null });
      expect(fake.startsOf(actions.get('db') as string)).toBe(2);

      fake.set(exec('db').id, 'failed', 3);
      await tick(1000);
      fake.set(exec('db').id, 'failed', 4);
      await tick();

      const done = service.getRun(run.id);
      expect(member(done, 'db')).toMatchObject({
        state: 'failed',
        attempt: 3,
        reasonCode: 'retries_exhausted',
        reasonParams: { attempts: 3 },
        tolerated: false,
        nextRetryAt: null,
      });
      expect(member(done, 'api')).toMatchObject({ state: 'blocked', blockedBy: ['db'] });
      expect(done.status).toBe('failed');
      expect(fake.startsOf(actions.get('api') as string)).toBe(0);

      const node = service.getNode(run.id, 'db');
      expect(
        node.attempts.map((attempt) => [attempt.attempt, attempt.state, attempt.exitCode]),
      ).toEqual([
        [1, 'failed', 2],
        [2, 'failed', 3],
        [3, 'failed', 4],
      ]);
      expect(new Set(node.attempts.map((attempt) => attempt.executionId)).size).toBe(3);
    });

    it('goes on after a retry that succeeds', async () => {
      build(
        { db: { retry: { maxAttempts: 2, backoff: { kind: 'fixed', delayMs: 200 } } }, api: {} },
        [['api', 'db']],
      );
      const run = await start();
      fake.set(exec('db').id, 'failed', 1);
      await tick(200);
      expect(live(run.id, 'db').attempt).toBe(2);
      await tick(SETTLE_MS);
      expect(live(run.id, 'api').state).toBe('running');
      await tick(SETTLE_MS);
      expect(service.getRun(run.id).status).toBe('completed');
    });

    it('never retries a cancelled attempt', async () => {
      build({ db: { retry: { maxAttempts: 3 } } });
      const run = await start();
      fake.set(exec('db').id, 'cancelled');
      await tick(5000);
      expect(live(run.id, 'db')).toMatchObject({
        state: 'failed',
        reasonCode: 'cancelled_before_ready',
        attempt: 1,
      });
      expect(fake.startsOf(actions.get('db') as string)).toBe(1);
    });

    it('times an attempt out, cancels what has not started and retries', async () => {
      fake.initial = 'starting';
      build({
        db: { timeoutMs: 500, retry: { maxAttempts: 2, backoff: { kind: 'fixed', delayMs: 100 } } },
      });
      const run = await start();
      await tick(499);
      expect(live(run.id, 'db').state).toBe('starting');
      await tick(1);
      expect(live(run.id, 'db')).toMatchObject({ state: 'retrying', attempt: 1 });
      expect(fake.cancelled).toEqual(['e1']);
      await tick(100);
      expect(live(run.id, 'db')).toMatchObject({
        state: 'starting',
        attempt: 2,
        executionId: 'e2',
      });
      await tick(500);
      expect(live(run.id, 'db')).toMatchObject({
        state: 'failed',
        reasonCode: 'retries_exhausted',
        reasonParams: { attempts: 2 },
      });
      const attempts = service.getNode(run.id, 'db').attempts;
      expect(attempts.map((attempt) => attempt.state)).toEqual(['timed_out', 'timed_out']);
    });

    it('measures the timeout from each attempt, and a ready service is not timed out', async () => {
      build({ db: { timeoutMs: 1000 } });
      const run = await start();
      await tick(SETTLE_MS);
      await tick(5000);
      expect(live(run.id, 'db').state).toBe('running');
      expect(service.getRun(run.id).status).toBe('completed');
    });

    it('tolerates a failure of a continue-on-error member: dependents carry on', async () => {
      build({ lint: { onError: 'continue' }, api: {} }, [['api', 'lint']]);
      const run = await start();
      fake.set(exec('lint').id, 'failed', 1);
      await tick(SETTLE_MS * 2);
      const done = service.getRun(run.id);
      expect(member(done, 'lint')).toMatchObject({ state: 'failed', tolerated: true });
      expect(member(done, 'api').state).toBe('running');
      expect(done.status).toBe('completed');
      expect(done.summary).toMatchObject({ failed: 1, tolerated: 1, blocked: 0 });
    });
  });

  describe('edge conditions', () => {
    const FLOW: Record<string, NodeSpec> = {
      build: { readiness: 'succeeded' },
      deploy: {},
      notify: {},
      cleanup: {},
    };
    const EDGES: Edge[] = [
      ['deploy', 'build', 'on_success'],
      ['notify', 'build', 'on_failure'],
      ['cleanup', 'build', 'on_complete'],
    ];

    it('runs the failure handler and the cleanup, and blocks the success step', async () => {
      build(FLOW, EDGES);
      const run = await start();
      fake.set(exec('build').id, 'failed', 1);
      await tick(SETTLE_MS * 2);
      const done = service.getRun(run.id);
      expect(member(done, 'build').state).toBe('failed');
      expect(member(done, 'deploy')).toMatchObject({ state: 'blocked', blockedBy: ['build'] });
      expect(member(done, 'notify').state).toBe('running');
      expect(member(done, 'cleanup').state).toBe('running');
      expect(done.status).toBe('partial');
    });

    it('skips the failure handler when the source succeeds', async () => {
      build(FLOW, EDGES);
      const run = await start();
      fake.set(exec('build').id, 'succeeded', 0);
      await tick(SETTLE_MS * 2);
      const done = service.getRun(run.id);
      expect(member(done, 'build').state).toBe('succeeded');
      expect(member(done, 'deploy').state).toBe('running');
      expect(member(done, 'notify')).toMatchObject({
        state: 'skipped',
        reasonCode: 'condition_not_met',
      });
      expect(member(done, 'cleanup').state).toBe('running');
      expect(done.status).toBe('completed');
    });

    it('combines several incoming edges with AND', async () => {
      build({ a: { readiness: 'succeeded' }, b: {}, c: {} }, [
        ['c', 'a'],
        ['c', 'b'],
      ]);
      const run = await start();
      await tick(SETTLE_MS * 2);
      // `b` is ready, `a` (a one-shot) has not finished: `c` keeps waiting.
      expect(live(run.id, 'b').state).toBe('running');
      expect(live(run.id, 'c').state).toBe('pending');
      fake.set(exec('a').id, 'succeeded', 0);
      await tick(SETTLE_MS);
      expect(live(run.id, 'c').state).toBe('running');
    });

    it('skips a disabled member and lets its dependents proceed', async () => {
      build({ db: { enabled: false }, api: {} }, [['api', 'db']]);
      const run = await start();
      await tick(SETTLE_MS);
      const current = service.getRun(run.id);
      expect(member(current, 'db')).toMatchObject({ state: 'skipped', reasonCode: 'disabled' });
      expect(member(current, 'api').state).toBe('running');
      expect(fake.startsOf(actions.get('db') as string)).toBe(0);
    });
  });

  describe('failure policy', () => {
    it('fail_fast skips what waits and cancels what is starting', async () => {
      fake.initial = 'starting';
      build({ a: {}, b: {}, c: {}, d: {} }, [['d', 'a']], { failurePolicy: 'fail_fast' });
      const run = await start();
      fake.set(exec('a').id, 'failed', 1);
      await tick();
      const current = service.getRun(run.id);
      expect(member(current, 'a').state).toBe('failed');
      expect(member(current, 'b')).toMatchObject({ state: 'stopped', reasonCode: 'fail_fast' });
      expect(member(current, 'c')).toMatchObject({ state: 'stopped', reasonCode: 'fail_fast' });
      expect(member(current, 'd')).toMatchObject({ state: 'skipped', reasonCode: 'fail_fast' });
      expect(fake.cancelled).toEqual([exec('b').id, exec('c').id]);
      expect(current.status).toBe('partial');
      expect(current.failurePolicy).toBe('fail_fast');
    });

    it('does not fail fast for a tolerated failure', async () => {
      fake.initial = 'starting';
      build({ a: { onError: 'continue' }, b: {} }, [], { failurePolicy: 'fail_fast' });
      const run = await start();
      fake.set(exec('a').id, 'failed', 1);
      await tick();
      expect(live(run.id, 'b').state).toBe('starting');
      expect(fake.cancelled).toEqual([]);
    });

    it('continues by default and lets a request ask for fail_fast', async () => {
      fake.initial = 'starting';
      build({ a: {}, b: {} });
      const run = await start();
      expect(run.failurePolicy).toBe('continue');
      fake.set(exec('a').id, 'failed', 1);
      await tick();
      expect(live(run.id, 'b').state).toBe('starting');
      await service.cancelRun(run.id);

      const strict = await start({ failurePolicy: 'fail_fast' });
      expect(strict.failurePolicy).toBe('fail_fast');
    });
  });

  describe('cancel', () => {
    it('cancels a run in the middle of a backoff: nothing starts again', async () => {
      build(
        { a: { retry: { maxAttempts: 3, backoff: { kind: 'fixed', delayMs: 1000 } } }, b: {} },
        [['b', 'a']],
      );
      const run = await start();
      fake.set(exec('a').id, 'failed', 1);
      await tick(10);
      expect(live(run.id, 'a').state).toBe('retrying');

      const cancelled = await service.cancelRun(run.id);
      expect(cancelled.status).toBe('cancelled');
      expect(member(cancelled, 'a')).toMatchObject({
        state: 'skipped',
        reasonCode: 'start_cancelled',
      });
      expect(member(cancelled, 'b')).toMatchObject({
        state: 'skipped',
        reasonCode: 'start_cancelled',
      });
      await tick(10_000);
      expect(fake.started).toHaveLength(1);
      // Idempotent on a finished run.
      expect((await service.cancelRun(run.id)).status).toBe('cancelled');
    });

    it('keeps members that already run', async () => {
      build({ a: {}, b: {} }, [['b', 'a']]);
      const run = await start();
      const cancelled = await service.cancelRun(run.id);
      expect(cancelled.status).toBe('cancelled');
      expect(member(cancelled, 'a').state).toBe('running');
      expect(member(cancelled, 'b').state).toBe('skipped');
      expect(fake.cancelled).toEqual([]);
    });

    it('stops the members it started when asked to', async () => {
      build({ x: {}, y: {} }, [['y', 'x']]);
      const run = await start();
      await service.cancelRun(run.id, { stopStarted: true });
      await tick();
      expect(fake.cancelled).toEqual([exec('x').id]);
      expect(member(service.getRun(run.id), 'x').state).toBe('stopped');
    });

    it('a stop issued while the run begins cancels it before anything starts', async () => {
      build({ a: {}, b: {} }, [['b', 'a']]);
      const run = service.start(workspaceId);
      const stop = service.stop(workspaceId);
      await tick();
      expect(fake.started).toHaveLength(0);
      expect(service.getRun(run.id).status).toBe('cancelled');
      expect((await service.waitForRun(stop.id)).status).toBe('completed');
    });
  });

  describe('manual node actions', () => {
    async function failedChain() {
      build({ db: {}, api: {}, web: {} }, [
        ['api', 'db'],
        ['web', 'api'],
      ]);
      const run = await start();
      fake.set(exec('db').id, 'failed', 1);
      await tick();
      return run;
    }

    it('lists what a state allows and refuses the rest with the allowed set', async () => {
      const run = await failedChain();
      expect(service.getRun(run.id).status).toBe('failed');
      expect(() => service.nodeAction(run.id, 'api', 'mark_success')).toThrow(
        WorkspaceNodeActionInvalidError,
      );
      try {
        service.nodeAction(run.id, 'web', 'retry');
        expect.unreachable();
      } catch (error) {
        expect(error).toMatchObject({ state: 'blocked', allowed: ['skip'], action: 'retry' });
      }
      expect(() => service.nodeAction(run.id, 'nope', 'skip')).toThrow(/not found/i);
    });

    it('mark_success resolves a failed member by hand: dependents go on, the audit is written', async () => {
      const run = await failedChain();
      const marked = service.nodeAction(run.id, 'db', 'mark_success', 'fixed by hand');
      expect(marked).toMatchObject({
        state: 'succeeded',
        overridden: true,
        reasonCode: 'marked_success',
        tolerated: false,
      });
      expect(audit).toEqual([
        {
          type: 'workspace.node.mark_success',
          workspaceId,
          runId: run.id,
          memberId: 'db',
          reason: 'fixed by hand',
        },
      ]);
      expect(service.getRun(run.id).status).toBe('in_progress'); // the finished run took up work again
      await tick(SETTLE_MS * 3);
      const done = service.getRun(run.id);
      expect(member(done, 'api').state).toBe('running');
      expect(member(done, 'web').state).toBe('running');
      expect(done.status).toBe('completed');
    });

    it('skip resolves a failed member too, and is audited without a reason', async () => {
      const run = await failedChain();
      service.nodeAction(run.id, 'db', 'skip');
      await tick(SETTLE_MS * 3);
      const done = service.getRun(run.id);
      expect(member(done, 'db')).toMatchObject({
        state: 'skipped',
        overridden: true,
        reasonCode: 'manually_skipped',
      });
      expect(member(done, 'web').state).toBe('running');
      expect(audit.map((entry) => [entry.type, entry.reason])).toEqual([
        ['workspace.node.skip', null],
      ]);
    });

    it('retry gives a failed member a fresh attempt budget; retry_now skips the backoff', async () => {
      build({ db: { retry: { maxAttempts: 2, backoff: { kind: 'fixed', delayMs: 60_000 } } } });
      const run = await start();
      fake.set(exec('db').id, 'failed', 1);
      await tick();
      expect(live(run.id, 'db').state).toBe('retrying');
      service.nodeAction(run.id, 'db', 'retry_now');
      await tick();
      expect(live(run.id, 'db')).toMatchObject({ state: 'running', attempt: 2 });

      fake.set(exec('db').id, 'failed', 1);
      await tick();
      expect(live(run.id, 'db')).toMatchObject({ state: 'failed', maxAttempts: 2 });
      expect(service.getRun(run.id).status).toBe('failed');

      service.nodeAction(run.id, 'db', 'retry');
      await tick();
      expect(service.getRun(run.id).status).toBe('in_progress');
      expect(live(run.id, 'db')).toMatchObject({ state: 'running', attempt: 3, maxAttempts: 4 });
      await tick(SETTLE_MS);
      expect(service.getRun(run.id).status).toBe('completed');
    });

    it('cancel stops a member that is starting, and its dependents are blocked', async () => {
      fake.initial = 'starting';
      build({ db: {}, api: {} }, [['api', 'db']]);
      const run = await start();
      service.nodeAction(run.id, 'db', 'cancel');
      await tick();
      const current = service.getRun(run.id);
      expect(member(current, 'db').state).toBe('stopped');
      expect(fake.cancelled).toEqual([exec('db').id]);
      expect(member(current, 'api')).toMatchObject({ state: 'blocked', blockedBy: ['db'] });
    });

    it('refuses to reopen a run while another one is in progress', async () => {
      const run = await failedChain();
      const other = service.start(workspaceId);
      expect(other.id).not.toBe(run.id);
      expect(() => service.nodeAction(run.id, 'db', 'skip')).toThrow(/busy/i);
    });
  });

  describe('retry of a whole run', () => {
    async function partial() {
      build({ db: {}, api: {}, web: {} }, [
        ['api', 'db'],
        ['web', 'api'],
      ]);
      const run = await start();
      await tick(SETTLE_MS);
      fake.set(exec('api').id, 'failed', 1);
      await tick(SETTLE_MS);
      return run;
    }

    it('continues from the failed members: what runs is adopted, the rest runs again', async () => {
      const first = await partial();
      expect(service.getRun(first.id).status).toBe('partial');
      const second = service.retryRun(first.id, { mode: 'failed' });
      expect(second.resumeOf).toBe(first.id);
      expect(member(second, 'db')).toMatchObject({ state: 'running', executionId: 'e1' });
      await tick(SETTLE_MS * 3);
      const done = service.getRun(second.id);
      expect(done.status).toBe('completed');
      expect(fake.startsOf(actions.get('db') as string)).toBe(1);
      expect(fake.startsOf(actions.get('api') as string)).toBe(2);
      expect(member(done, 'web').state).toBe('running');
    });

    it('retries a branch: the chosen member and what depends on it, the rest is read live', async () => {
      const first = await partial();
      const second = service.retryRun(first.id, { mode: 'branch', memberIds: ['api'] });
      expect(second.members.map((entry) => entry.memberId)).toEqual(['api', 'web']);
      expect(second.scope).toEqual({
        memberIds: ['api'],
        withDependencies: false,
        withDependents: true,
      });
      await tick(SETTLE_MS * 3);
      const done = service.getRun(second.id);
      expect(done.status).toBe('completed');
      expect(fake.startsOf(actions.get('db') as string)).toBe(1);
    });

    it('runs everything again with `all`, and only a start run can be retried', async () => {
      const first = await partial();
      const second = service.retryRun(first.id, { mode: 'all' });
      expect(second.members.map((entry) => entry.state)).toEqual(Array(3).fill('pending'));
      await tick(SETTLE_MS * 3);
      // The still running `db` is adopted, not started twice.
      expect(fake.startsOf(actions.get('db') as string)).toBe(1);
      const stop = service.stop(workspaceId);
      await tick(SETTLE_MS);
      expect(() => service.retryRun(stop.id, { mode: 'all' })).toThrow(/not a start run/);
    });
  });

  describe('scoped runs', () => {
    it('starts one member and, when asked, what it needs; others are read from live state', async () => {
      build({ db: {}, api: {}, web: {} }, [
        ['api', 'db'],
        ['web', 'api'],
      ]);
      const lone = service.runMember(workspaceId, 'api').run as WorkspaceRun;
      expect(lone.members.map((entry) => entry.memberId)).toEqual(['api']);
      await tick();
      // `db` is not running: the edge cannot be satisfied.
      expect(member(service.getRun(lone.id), 'api')).toMatchObject({
        state: 'blocked',
        blockedBy: ['db'],
      });

      const withDeps = service.runMember(workspaceId, 'api', { withDependencies: true })
        .run as WorkspaceRun;
      expect(withDeps.members.map((entry) => entry.memberId)).toEqual(['db', 'api']);
      await tick(SETTLE_MS * 3);
      expect(service.getRun(withDeps.id).status).toBe('completed');
      expect(fake.startsOf(actions.get('web') as string)).toBe(0);

      const withAll = service.runMember(workspaceId, 'db', { withDependents: true })
        .run as WorkspaceRun;
      expect(withAll.members.map((entry) => entry.memberId)).toEqual(['db', 'api', 'web']);
      expect(withAll.scope).toEqual({
        memberIds: ['db'],
        withDependencies: false,
        withDependents: true,
      });
    });

    it('starts an ad hoc action of the member project without a run', async () => {
      build({ db: {} });
      const other = new ProjectsRepository(database).createAction({
        projectId,
        category: 'run',
        name: 'seed',
        executable: process.execPath,
        args: ['-e', '0'],
        workingDirectory: directory,
      });
      const result = service.runMember(workspaceId, 'db', { actionId: other.id });
      expect(result.run).toBeNull();
      expect(result.adHoc).toMatchObject({ actionId: other.id, actionName: 'seed' });
      await tick();
      expect(service.status(workspaceId).activeRunId).toBeNull();
      const run = service.start(workspaceId);
      await tick();
      expect(service.getNode(run.id, 'db').adHoc).toHaveLength(1);
    });
  });

  describe('events', () => {
    it('publishes node deltas, the run header at its edges, and live member changes outside a run', async () => {
      build({ db: {}, api: {} }, [['api', 'db']]);
      const run = await start();
      await tick(SETTLE_MS * 3);
      expect(service.getRun(run.id).status).toBe('completed');

      const headers = deltas.filter((event) => event.type === 'run-state');
      expect(headers.map((event) => event.type === 'run-state' && event.run.status)).toEqual([
        'in_progress',
        'completed',
      ]);
      const nodes = deltas.flatMap((event) => (event.type === 'node' ? [event.node] : []));
      expect(nodes.filter((node) => node.memberId === 'db').map((node) => node.state)).toContain(
        'running',
      );
      expect(nodes.every((node) => !JSON.stringify(node).includes('envOverrides'))).toBe(true);

      deltas.length = 0;
      fake.set(exec('db').id, 'cancelled');
      await tick(DEFAULT_LIVE);
      const live = deltas.filter((event) => event.type === 'member-live');
      expect(live).toEqual([
        {
          type: 'member-live',
          workspaceId,
          members: [{ memberId: 'db', state: 'idle', executionId: null, lastState: 'cancelled' }],
        },
      ]);
    });

    it('sends no live change for an execution the run in progress owns', async () => {
      fake.initial = 'starting';
      build({ db: {} });
      await start();
      deltas.length = 0;
      fake.set(exec('db').id, 'running');
      await tick(DEFAULT_LIVE * 2);
      expect(deltas.filter((event) => event.type === 'member-live')).toEqual([]);
    });
  });

  describe('storage', () => {
    it('stores the run and its nodes, and serves history from the database once memory dropped it', async () => {
      const small = makeService({ maxRuns: 1, retention: { maxRuns: 3 } });
      fake.sink = (record) => small.handleExecutionEvent({ type: 'state', execution: record });
      build({ db: { onError: 'continue' }, api: {} }, [['api', 'db']], {}, small);
      const ids: string[] = [];
      for (let index = 0; index < 5; index += 1) {
        const run = small.start(workspaceId);
        ids.push(run.id);
        await tick();
        fake.set(
          fake.latest(actions.get('db') as string).id,
          index === 1 ? 'failed' : 'running',
          index === 1 ? 1 : null,
        );
        await tick(SETTLE_MS * 3);
        await small.waitForRun(run.id);
        fake.set(fake.latest(actions.get('db') as string).id, 'cancelled');
        fake.set(fake.latest(actions.get('api') as string).id, 'cancelled');
        await tick(10);
      }
      const listed = small.listRuns(workspaceId);
      // Newest first, at most the retention (3): the two oldest were pruned from the database.
      expect(listed.map((run) => run.id)).toEqual([ids[4], ids[3], ids[2]]);
      const stored = listed[2] as WorkspaceRun;
      expect(stored.members.map((entry) => entry.projectName)).toEqual(['proj', 'proj']);
      expect(stored.status).toBe('completed');
      expect(small.getRun(ids[2] as string).members[0]?.attempt).toBeGreaterThan(0);
      expect(() => small.getRun(ids[0] as string)).toThrow(/not found/i);
      expect(small.getNode(ids[2] as string, 'db').attempts.length).toBeGreaterThan(0);
      expect(small.listRuns(workspaceId, { limit: 1 }).map((run) => run.id)).toEqual([ids[4]]);
      expect(small.listRuns(workspaceId, { before: stored.startedAt }).length).toBeLessThanOrEqual(
        2,
      );
      expect(small.latestRun(workspaceId, 'start')?.id).toBe(ids[4]);
    });

    it('closes a run a dead backend left in progress as interrupted', async () => {
      fake.initial = 'starting';
      build({ a: {}, b: {}, c: {} }, [['c', 'b']], { maxConcurrency: 1 });
      const run = await start();
      await tick(300); // the periodic flush wrote the state of the running run
      const before = runs.getRun(run.id);
      expect(before?.run.status).toBe('in_progress');
      expect(before?.nodes.map((node) => node.state)).toEqual(['starting', 'queued', 'pending']);

      // "Restart": a new process sees the same database.
      const reborn = makeService();
      expect(reborn.recoverOnStartup()).toBe(1);
      const recovered = reborn.getRun(run.id);
      expect(recovered.status).toBe('failed');
      expect(recovered.finishedAt).toEqual(expect.any(Number));
      expect(
        recovered.members.map((entry) => [entry.memberId, entry.state, entry.reasonCode]),
      ).toEqual([
        ['a', 'failed', 'interrupted'],
        ['b', 'skipped', 'interrupted'],
        ['c', 'skipped', 'interrupted'],
      ]);
      expect(reborn.recoverOnStartup()).toBe(0);
      expect(reborn.listRuns(workspaceId).map((entry) => entry.id)).toEqual([run.id]);
      // A run that is only history cannot be acted upon.
      expect(() => reborn.nodeAction(run.id, 'a', 'retry')).toThrow(
        WorkspaceNodeActionInvalidError,
      );
    });

    it('works without a repository: runs live in memory only', async () => {
      const memory = new WorkspacesService({
        repository: new WorkspacesRepository(database),
        projects: new ProjectsRepository(database),
        executions: fake,
        settleMs: SETTLE_MS,
      });
      services.push(memory);
      fake.sink = (record) => memory.handleExecutionEvent({ type: 'state', execution: record });
      build({ db: {} }, [], {}, memory);
      const run = memory.start(workspaceId);
      await tick(SETTLE_MS * 2);
      expect(memory.getRun(run.id).status).toBe('completed');
      expect(memory.recoverOnStartup()).toBe(0);
      expect(runs.listRuns(workspaceId)).toEqual([]);
    });
  });
});

const DEFAULT_LIVE = 100;
