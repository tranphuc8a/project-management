import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database';
import { ExecutionsRepository } from '../../src/repositories/executions';
import { ProjectsRepository } from '../../src/repositories/projects';

const command = { executable: 'npm', args: ['run', 'dev'], cwd: '/work/app', useShell: false };

describe('ExecutionsRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: ExecutionsRepository;

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new ExecutionsRepository(database);
  });
  afterEach(() => database.close());

  it('creates, updates and reads an execution with its command and masked environment snapshot', () => {
    const created = repository.createExecution({
      projectId: 'p1',
      actionId: 'a1',
      actionName: 'Run',
      command,
      environment: { TOKEN: '***', MODE: 'dev' },
      timeoutMs: 5000,
      maxAttempts: 2,
      queuedAt: 100,
    });
    expect(created).toMatchObject({ state: 'queued', attempt: 1, maxAttempts: 2, queuedAt: 100 });
    expect(created.command).toEqual(command);
    expect(created.environment).toEqual({ TOKEN: '***', MODE: 'dev' });

    const finished = repository.updateExecution(created.id, {
      state: 'succeeded',
      exitCode: 0,
      startedAt: 110,
      endedAt: 210,
      durationMs: 100,
    });
    expect(finished).toMatchObject({ state: 'succeeded', exitCode: 0, durationMs: 100 });
    expect(() => repository.updateExecution('missing', { state: 'failed' })).toThrow(/not found/);
  });

  it('lists newest first with project/state filters and pagination', () => {
    for (const [index, state] of (['succeeded', 'failed', 'running'] as const).entries()) {
      repository.createExecution({
        projectId: index === 2 ? 'p2' : 'p1',
        actionId: 'a1',
        actionName: 'Run',
        command,
        state,
        queuedAt: 100 + index,
      });
    }
    expect(repository.listExecutions().map((e) => e.state)).toEqual([
      'running',
      'failed',
      'succeeded',
    ]);
    expect(repository.listExecutions({ projectId: 'p1' })).toHaveLength(2);
    expect(repository.listExecutions({ state: 'failed' })).toHaveLength(1);
    expect(repository.listExecutions({ limit: 1, offset: 1 })[0]?.state).toBe('failed');
  });

  it('keeps every attempt and rejects a duplicate attempt number', () => {
    const execution = repository.createExecution({
      projectId: 'p1',
      actionId: 'a1',
      actionName: 'Run',
      command,
    });
    repository.recordAttempt({
      executionId: execution.id,
      attempt: 1,
      state: 'failed',
      exitCode: 1,
      signal: null,
      startedAt: 1,
      endedAt: 2,
    });
    repository.recordAttempt({
      executionId: execution.id,
      attempt: 2,
      state: 'succeeded',
      exitCode: 0,
      signal: null,
      startedAt: 3,
      endedAt: 4,
    });
    expect(repository.listAttempts(execution.id).map((a) => [a.attempt, a.state])).toEqual([
      [1, 'failed'],
      [2, 'succeeded'],
    ]);
    expect(() =>
      repository.recordAttempt({
        executionId: execution.id,
        attempt: 1,
        state: 'failed',
        exitCode: 1,
        signal: null,
        startedAt: 1,
        endedAt: 2,
      }),
    ).toThrow();
  });

  it('closes non-terminal executions as interrupted on startup and leaves finished ones', () => {
    const running = repository.createExecution({
      projectId: 'p1',
      actionId: 'a1',
      actionName: 'Run',
      command,
      state: 'running',
    });
    const done = repository.createExecution({
      projectId: 'p1',
      actionId: 'a1',
      actionName: 'Run',
      command,
      state: 'succeeded',
    });
    expect(repository.failInterruptedExecutions(999)).toBe(1);
    expect(repository.getExecution(running.id)).toMatchObject({
      state: 'failed',
      signal: 'INTERRUPTED',
      endedAt: 999,
    });
    expect(repository.getExecution(done.id)?.state).toBe('succeeded');
  });

  it('preserves execution history when the project record is deleted', () => {
    const projects = new ProjectsRepository(database);
    const project = projects.createProject({ name: 'Demo', path: '/tmp/demo-history' });
    const execution = repository.createExecution({
      projectId: project.id,
      actionId: 'a1',
      actionName: 'Run',
      command,
      state: 'succeeded',
    });
    expect(projects.deleteProject(project.id)).toBe(true);
    expect(repository.getExecution(execution.id)).not.toBeNull();
  });
  it('stores the tty flag (default off) and closes a running tty execution as INTERRUPTED', () => {
    const pipe = repository.createExecution({
      projectId: 'p1',
      actionId: 'a1',
      actionName: 'Run',
      command,
    });
    const terminal = repository.createExecution({
      projectId: 'p1',
      actionId: 'a1',
      actionName: 'Run',
      command,
      tty: true,
      state: 'running',
    });
    expect(pipe.tty).toBe(false);
    expect(repository.getExecution(terminal.id)?.tty).toBe(true);
    expect(repository.listExecutions().map((row) => [row.id, row.tty])).toContainEqual([
      terminal.id,
      true,
    ]);

    // A pseudo-terminal cannot be re-adopted: after a restart it is failed like every other run.
    expect(repository.failInterruptedExecutions(5)).toBe(2);
    expect(repository.getExecution(terminal.id)).toMatchObject({
      state: 'failed',
      signal: 'INTERRUPTED',
      tty: true,
    });
  });
});
