import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database';
import { ManagedProcessesRepository } from '../../src/repositories/managed-processes';
import {
  PortBindingConflictError,
  PortBindingsRepository,
} from '../../src/repositories/port-bindings';
import { ProjectsRepository } from '../../src/repositories/projects';

describe('PortBindingsRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let bindings: PortBindingsRepository;
  let projectId: string;
  let actionId: string;

  beforeEach(() => {
    database = openDatabase(':memory:');
    bindings = new PortBindingsRepository(database);
    const projects = new ProjectsRepository(database);
    projectId = projects.createProject({ name: 'App', path: '/work/app' }).id;
    actionId = projects.createAction({
      projectId,
      category: 'run',
      name: 'Dev',
      executable: 'npm',
      workingDirectory: '/work/app',
    }).id;
  });
  afterEach(() => database.close());

  it('creates project-wide and action bindings and lists them by filter', () => {
    const wide = bindings.create({ projectId, port: 3000, label: 'web' });
    const scoped = bindings.create({ projectId, actionId, port: 3001 });
    expect(wide).toMatchObject({ projectId, actionId: null, port: 3000, label: 'web' });
    expect(scoped).toMatchObject({ actionId, port: 3001, label: '' });

    expect(bindings.list({ projectId }).map((b) => b.port)).toEqual([3000, 3001]);
    expect(bindings.list({ actionId }).map((b) => b.id)).toEqual([scoped.id]);
    expect(bindings.list({ port: 3000 }).map((b) => b.id)).toEqual([wide.id]);
  });

  it('rejects an out-of-range port and a duplicate binding for the same target', () => {
    expect(() => bindings.create({ projectId, port: 0 })).toThrow(RangeError);
    expect(() => bindings.create({ projectId, port: 70_000 })).toThrow(RangeError);
    bindings.create({ projectId, port: 3000 });
    expect(() => bindings.create({ projectId, port: 3000 })).toThrow(PortBindingConflictError);
    // Same port for a specific action is a different target.
    expect(bindings.create({ projectId, actionId, port: 3000 }).actionId).toBe(actionId);
  });

  it('rejects bindings that reference a missing project or action', () => {
    expect(() => bindings.create({ projectId: 'missing', port: 3000 })).toThrow();
    expect(() => bindings.create({ projectId, actionId: 'missing', port: 3000 })).toThrow();
  });

  it('updates port and label, and keeps the uniqueness rule', () => {
    const first = bindings.create({ projectId, port: 3000 });
    bindings.create({ projectId, port: 3002 });
    const updated = bindings.update(first.id, { port: 3003, label: 'api' });
    expect(updated).toMatchObject({ port: 3003, label: 'api' });
    expect(() => bindings.update(first.id, { port: 3002 })).toThrow(PortBindingConflictError);
    expect(() => bindings.update('missing', { label: 'x' })).toThrow();
  });

  it('removes bindings when the project is deleted, and deletes one binding on request', () => {
    const one = bindings.create({ projectId, port: 3000 });
    bindings.create({ projectId, actionId, port: 3001 });
    expect(bindings.delete(one.id)).toBe(true);
    expect(bindings.delete(one.id)).toBe(false);
    new ProjectsRepository(database).deleteProject(projectId);
    expect(bindings.list()).toEqual([]);
  });

  it('reads the port configured directly on an action', () => {
    expect(bindings.getActionPort(actionId)).toBeNull();
    database.prepare('UPDATE actions SET port = 8080 WHERE id = ?').run(actionId);
    expect(bindings.getActionPort(actionId)).toBe(8080);
    expect(bindings.getActionPort('missing')).toBeNull();
  });
});

describe('ManagedProcessesRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: ManagedProcessesRepository;
  const base = {
    executionId: 'e1',
    projectId: 'p1',
    actionId: 'a1',
    pid: 4242,
    startTicks: 777,
    startedAt: 1000,
    commandHash: 'hash',
    command: { executable: 'node', args: ['server.js'], cwd: '/work/app' },
  };

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new ManagedProcessesRepository(database);
  });
  afterEach(() => database.close());

  it('registers a running process and returns its identity fields', () => {
    const record = repository.register({ id: 'i1', ...base });
    expect(record).toMatchObject({
      id: 'i1',
      pid: 4242,
      startTicks: 777,
      attempt: 1,
      state: 'running',
      endedAt: null,
      command: base.command,
    });
    expect(repository.listRunning().map((r) => r.id)).toEqual(['i1']);
  });

  it('stores a missing start identity as null', () => {
    expect(repository.register({ id: 'i1', ...base, startTicks: null }).startTicks).toBeNull();
  });

  it('closes a process once: exited or lost, never both', () => {
    repository.register({ id: 'i1', ...base });
    repository.register({ id: 'i2', ...base, pid: 4243 });
    expect(repository.markExited('i1', 2000)).toBe(true);
    expect(repository.markExited('i1', 3000)).toBe(false);
    expect(repository.markLost('i1', 'gone')).toBe(false);
    expect(repository.markLost('i2', 'pid reused', 2500)).toBe(true);

    expect(repository.get('i1')).toMatchObject({ state: 'exited', endedAt: 2000 });
    expect(repository.get('i2')).toMatchObject({
      state: 'lost',
      lostReason: 'pid reused',
      endedAt: 2500,
    });
    expect(repository.listRunning()).toEqual([]);
    expect(repository.listLost().map((r) => r.id)).toEqual(['i2']);
  });

  it('prunes only closed records older than the cutoff', () => {
    repository.register({ id: 'old', ...base });
    repository.register({ id: 'new', ...base, pid: 1 });
    repository.register({ id: 'live', ...base, pid: 2 });
    repository.markExited('old', 100);
    repository.markLost('new', 'gone', 900);
    expect(repository.prune(500)).toBe(1);
    expect(repository.get('old')).toBeNull();
    expect(repository.get('new')).not.toBeNull();
    expect(repository.get('live')).not.toBeNull();
  });
});
