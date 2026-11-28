import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database';
import {
  WorkflowNameConflictError,
  WorkflowNotFoundError,
  WorkflowsRepository,
} from '../../src/repositories/workflows';

const definition = {
  nodes: [
    { id: 'a', type: 'action', actionId: 'act-1' },
    { id: 'b', type: 'script', script: { executable: 'node', args: ['-v'] } },
  ],
  edges: [{ from: 'a', to: 'b' }],
};

describe('WorkflowsRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: WorkflowsRepository;

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new WorkflowsRepository(database);
  });
  afterEach(() => database.close());

  it('creates, reads, updates and lists workflow definitions', () => {
    const created = repository.createWorkflow({
      name: 'Release',
      description: 'ship it',
      projectId: 'p1',
      definition,
      now: 100,
    });
    expect(created).toMatchObject({
      name: 'Release',
      description: 'ship it',
      projectId: 'p1',
      isTemplate: false,
      createdAt: 100,
      updatedAt: 100,
    });
    expect(created.definition).toEqual(definition);
    expect(repository.getWorkflow(created.id)).toEqual(created);
    expect(repository.getWorkflow('missing')).toBeNull();

    const template = repository.createWorkflow({ name: 'Template', isTemplate: true, definition });
    expect(repository.listWorkflows().map((w) => w.name)).toEqual(['Release', 'Template']);
    expect(repository.listWorkflows({ templates: true }).map((w) => w.id)).toEqual([template.id]);
    expect(repository.listWorkflows({ projectId: 'p1' }).map((w) => w.id)).toEqual([created.id]);

    const updated = repository.updateWorkflow(created.id, {
      name: 'Release v2',
      projectId: null,
      definition: { nodes: [], edges: [] },
      now: 200,
    });
    expect(updated).toMatchObject({ name: 'Release v2', projectId: null, updatedAt: 200 });
    expect(updated.definition).toEqual({ nodes: [], edges: [] });
    expect(() => repository.updateWorkflow('missing', { name: 'x' })).toThrow(
      WorkflowNotFoundError,
    );
  });

  it('rejects duplicate names case-insensitively', () => {
    repository.createWorkflow({ name: 'Build', definition });
    expect(() => repository.createWorkflow({ name: 'build', definition })).toThrow(
      WorkflowNameConflictError,
    );
    const other = repository.createWorkflow({ name: 'Other', definition });
    expect(() => repository.updateWorkflow(other.id, { name: 'BUILD' })).toThrow(
      WorkflowNameConflictError,
    );
  });

  it('creates a run with pending node runs and updates it', () => {
    const workflow = repository.createWorkflow({ name: 'Build', definition });
    const run = repository.createRun({ workflow, nodeIds: ['a', 'b'], now: 10 });
    expect(run).toMatchObject({
      workflowId: workflow.id,
      workflowName: 'Build',
      state: 'queued',
      trigger: 'manual',
      queuedAt: 10,
      startedAt: null,
    });
    expect(run.definition).toEqual(definition);
    expect(repository.listNodeRuns(run.id).map((n) => [n.nodeId, n.state])).toEqual([
      ['a', 'pending'],
      ['b', 'pending'],
    ]);

    expect(repository.updateRun(run.id, { state: 'running', startedAt: 20 })).toMatchObject({
      state: 'running',
      startedAt: 20,
      endedAt: null,
    });
    repository.updateNodeRun(run.id, 'a', {
      state: 'succeeded',
      attempts: 2,
      exitCode: 0,
      executionId: 'exec-1',
      output: 'hello\n',
      startedAt: 21,
      endedAt: 25,
    });
    expect(repository.getNodeRun(run.id, 'a')).toMatchObject({
      state: 'succeeded',
      attempts: 2,
      exitCode: 0,
      executionId: 'exec-1',
      output: 'hello\n',
      error: null,
    });
    expect(repository.getNodeRun(run.id, 'b')?.state).toBe('pending');
    expect(() => repository.updateNodeRun(run.id, 'ghost', { state: 'failed' })).toThrow();
  });

  it('lists runs newest first with filters and pagination', () => {
    const one = repository.createWorkflow({ name: 'One', definition });
    const two = repository.createWorkflow({ name: 'Two', definition });
    const first = repository.createRun({ workflow: one, nodeIds: ['a'], now: 1 });
    const second = repository.createRun({ workflow: two, nodeIds: ['a'], now: 2 });
    const third = repository.createRun({ workflow: one, nodeIds: ['a'], now: 3 });
    repository.updateRun(first.id, { state: 'succeeded' });
    expect(repository.listRuns().map((r) => r.id)).toEqual([third.id, second.id, first.id]);
    expect(repository.listRuns({ workflowId: one.id }).map((r) => r.id)).toEqual([
      third.id,
      first.id,
    ]);
    expect(repository.listRuns({ state: 'succeeded' }).map((r) => r.id)).toEqual([first.id]);
    expect(repository.listRuns({ limit: 1, offset: 1 }).map((r) => r.id)).toEqual([second.id]);
  });

  it('keeps runs, node runs and the definition snapshot after the workflow is deleted', () => {
    const workflow = repository.createWorkflow({ name: 'Build', definition });
    const run = repository.createRun({ workflow, nodeIds: ['a', 'b'] });
    repository.updateNodeRun(run.id, 'a', { state: 'succeeded', executionId: 'exec-1' });

    expect(repository.deleteWorkflow(workflow.id)).toBe(true);
    expect(repository.deleteWorkflow(workflow.id)).toBe(false);
    expect(repository.getWorkflow(workflow.id)).toBeNull();

    expect(repository.getRun(run.id)).toMatchObject({
      workflowId: workflow.id,
      workflowName: 'Build',
    });
    expect(repository.getRun(run.id)?.definition).toEqual(definition);
    expect(repository.listNodeRuns(run.id)).toHaveLength(2);
    expect(repository.getNodeRun(run.id, 'a')?.executionId).toBe('exec-1');
    expect(repository.listRuns({ workflowId: workflow.id })).toHaveLength(1);

    // Deleting a run removes its node runs.
    expect(repository.deleteRun(run.id)).toBe(true);
    expect(repository.listNodeRuns(run.id)).toEqual([]);
  });

  it('closes interrupted runs on recovery and leaves finished ones alone', () => {
    const workflow = repository.createWorkflow({ name: 'Build', definition });
    const interrupted = repository.createRun({ workflow, nodeIds: ['a', 'b'] });
    repository.updateRun(interrupted.id, { state: 'running', startedAt: 1 });
    repository.updateNodeRun(interrupted.id, 'a', { state: 'running' });
    const done = repository.createRun({ workflow, nodeIds: ['a'] });
    repository.updateRun(done.id, { state: 'succeeded', endedAt: 5 });
    repository.updateNodeRun(done.id, 'a', { state: 'succeeded' });

    expect(repository.failInterruptedRuns(99)).toBe(1);
    expect(repository.getRun(interrupted.id)).toMatchObject({ state: 'failed', endedAt: 99 });
    expect(repository.getNodeRun(interrupted.id, 'a')?.state).toBe('failed');
    expect(repository.getNodeRun(interrupted.id, 'b')).toMatchObject({
      state: 'skipped',
      reason: 'backend restarted',
    });
    expect(repository.getRun(done.id)?.state).toBe('succeeded');
    expect(repository.getNodeRun(done.id, 'a')?.state).toBe('succeeded');
  });
});
