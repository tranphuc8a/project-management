import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyMigrations, loadMigrations } from '../../src/database';
import {
  WorkspaceRunsRepository,
  type WorkspaceRunAttemptRow,
  type WorkspaceRunNodeRow,
  type WorkspaceRunRow,
} from '../../src/repositories/workspace-runs';

function run(
  id: string,
  startedAt: number,
  overrides: Partial<WorkspaceRunRow> = {},
): WorkspaceRunRow {
  return {
    id,
    workspaceId: 'w1',
    operation: 'start',
    status: 'in_progress',
    scope: null,
    options: { settleMs: 300 },
    graph: { members: [], dependencies: [] },
    graphRevision: 3,
    resumeOf: null,
    trigger: 'manual',
    error: null,
    startedAt,
    finishedAt: null,
    ...overrides,
  };
}

function node(
  runId: string,
  memberId: string,
  state: string,
  extra: Partial<WorkspaceRunNodeRow> = {},
) {
  return {
    runId,
    memberId,
    state,
    attempt: 1,
    maxAttempts: 1,
    executionId: null,
    blockedBy: [],
    reason: null,
    reasonCode: null,
    reasonParams: null,
    tolerated: false,
    overridden: false,
    nextRetryAt: null,
    startedAt: null,
    endedAt: null,
    updatedAt: 1,
    ...extra,
  } satisfies WorkspaceRunNodeRow;
}

describe('WorkspaceRunsRepository', () => {
  let database: DatabaseSync;
  let repository: WorkspaceRunsRepository;

  beforeEach(() => {
    database = new DatabaseSync(':memory:');
    database.exec('PRAGMA foreign_keys = ON');
    applyMigrations(database, loadMigrations());
    database.exec(`
      INSERT INTO workspaces (id, name, description, created_at, updated_at)
        VALUES ('w1', 'One', '', 1, 1), ('w2', 'Two', '', 1, 1);
    `);
    repository = new WorkspaceRunsRepository(database);
  });

  it('saves a run with nodes and attempts and reads them back, upserting on a second save', () => {
    const attempt: WorkspaceRunAttemptRow = {
      runId: 'r1',
      memberId: 'a',
      attempt: 1,
      executionId: 'e1',
      state: 'failed',
      exitCode: 2,
      reasonCode: 'exit_code',
      startedAt: 5,
      endedAt: 9,
    };
    repository.save(
      run('r1', 10, { scope: { memberIds: ['a'] } }),
      [
        node('r1', 'a', 'retrying', {
          attempt: 2,
          maxAttempts: 3,
          nextRetryAt: 99,
          reasonParams: { attempt: 2 },
        }),
        node('r1', 'b', 'pending', { blockedBy: ['a'] }),
      ],
      [attempt],
    );
    repository.save(
      run('r1', 10, { status: 'completed', finishedAt: 50 }),
      [node('r1', 'a', 'succeeded', { attempt: 2, tolerated: true, overridden: true })],
      [{ ...attempt, state: 'succeeded', exitCode: 0 }],
    );

    const detail = repository.getRun('r1');
    expect(detail?.run).toMatchObject({
      id: 'r1',
      status: 'completed',
      finishedAt: 50,
      // scope, options and graph keep the first value: they never change after the start.
      scope: { memberIds: ['a'] },
      options: { settleMs: 300 },
      graphRevision: 3,
    });
    expect(detail?.nodes.map((row) => [row.memberId, row.state])).toEqual([
      ['a', 'succeeded'],
      ['b', 'pending'],
    ]);
    expect(detail?.nodes[0]).toMatchObject({
      tolerated: true,
      overridden: true,
      nextRetryAt: null,
    });
    expect(detail?.nodes[1]?.blockedBy).toEqual(['a']);
    expect(detail?.attempts).toEqual([{ ...attempt, state: 'succeeded', exitCode: 0 }]);
    expect(repository.getRun('missing')).toBeNull();
  });

  it('rolls the whole save back when one row is invalid', () => {
    expect(() => repository.save(run('r2', 11), [node('nope', 'a', 'pending')], [])).toThrow();
    expect(repository.getRun('r2')).toBeNull();
  });

  it('lists the newest runs first and filters by operation, status and cursor', () => {
    repository.save(run('r1', 10, { status: 'completed', finishedAt: 11 }), [], []);
    repository.save(
      run('r2', 20, { operation: 'stop', status: 'completed', finishedAt: 21 }),
      [],
      [],
    );
    repository.save(run('r3', 30, { status: 'failed', finishedAt: 31 }), [], []);
    repository.save(run('r4', 40, { workspaceId: 'w2' }), [], []);

    expect(repository.listRuns('w1').map((row) => row.id)).toEqual(['r3', 'r2', 'r1']);
    expect(repository.listRuns('w1', { operation: 'start' }).map((row) => row.id)).toEqual([
      'r3',
      'r1',
    ]);
    expect(repository.listRuns('w1', { status: 'failed' }).map((row) => row.id)).toEqual(['r3']);
    expect(repository.listRuns('w1', { before: 30, limit: 1 }).map((row) => row.id)).toEqual([
      'r2',
    ]);
  });

  it('closes runs left in progress as interrupted and reports their ids', () => {
    repository.save(
      run('r1', 10),
      [
        node('r1', 'queued', 'queued'),
        node('r1', 'retry', 'retrying', { nextRetryAt: 5 }),
        node('r1', 'wait', 'pending'),
        node('r1', 'boot', 'starting'),
        node('r1', 'live', 'running', { endedAt: null }),
        node('r1', 'done', 'succeeded', { endedAt: 4 }),
      ],
      [],
    );
    repository.save(run('r2', 20, { status: 'completed', finishedAt: 21 }), [], []);

    expect(repository.interruptActiveRuns(1000)).toEqual(['r1']);
    const detail = repository.getRun('r1');
    expect(detail?.run).toMatchObject({ status: 'failed', error: 'INTERRUPTED', finishedAt: 1000 });
    const states = Object.fromEntries(detail?.nodes.map((row) => [row.memberId, row]) ?? []);
    expect(states['queued']).toMatchObject({ state: 'skipped', reasonCode: 'interrupted' });
    expect(states['retry']).toMatchObject({
      state: 'skipped',
      reasonCode: 'interrupted',
      nextRetryAt: null,
    });
    expect(states['wait']).toMatchObject({ state: 'skipped', reasonCode: 'interrupted' });
    expect(states['boot']).toMatchObject({ state: 'failed', reasonCode: 'interrupted' });
    expect(states['live']).toMatchObject({ state: 'running', reasonCode: 'interrupted' });
    expect(states['done']).toMatchObject({ state: 'succeeded', reasonCode: null });
    expect(repository.getRun('r2')?.run.status).toBe('completed');
    expect(repository.interruptActiveRuns(2000)).toEqual([]);
  });

  it('prunes beyond the run count and the age, never an active run, and per workspace', () => {
    for (let index = 1; index <= 5; index += 1) {
      repository.save(
        run(`r${index}`, index * 100, { status: 'completed', finishedAt: index * 100 + 1 }),
        [node(`r${index}`, 'a', 'succeeded')],
        [],
      );
    }
    repository.save(run('active', 50), [], []); // oldest, but still in progress
    repository.save(
      run('other', 10, { workspaceId: 'w2', status: 'completed', finishedAt: 11 }),
      [],
      [],
    );

    expect(repository.prune('w1', { maxRuns: 3, olderThan: 0 })).toBe(2);
    expect(repository.listRuns('w1').map((row) => row.id)).toEqual(['r5', 'r4', 'r3', 'active']);
    expect(repository.listNodes('r1')).toEqual([]); // nodes go with the run (cascade)

    expect(repository.prune('w1', { maxRuns: 100, olderThan: 350 })).toBe(1);
    expect(repository.listRuns('w1').map((row) => row.id)).toEqual(['r5', 'r4', 'active']);
    expect(repository.getRun('other')).not.toBeNull();
  });

  it('deletes a workspace with its runs', () => {
    repository.save(run('r1', 10), [node('r1', 'a', 'pending')], []);
    database.exec("DELETE FROM workspaces WHERE id = 'w1'");
    expect(repository.getRun('r1')).toBeNull();
  });
});
