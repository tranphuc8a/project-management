import { describe, expect, it } from 'vitest';
import type {
  WorkflowRunDetailDto,
  WorkflowRunDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
  WorkspaceMemberStateDto,
} from '@dwp/contracts';
import {
  mergeTasks,
  progressPercent,
  progressText,
  workflowProgress,
  workflowTasks,
  workspaceProgress,
  workspaceTasks,
} from '../../src/panels/tasks-model';
import {
  isTerminalsUnavailable,
  normalizeSessions,
  terminalStatusKey,
} from '../../src/panels/terminals-probe';
import { ApiClientError } from '../../src/api/client';

const member = (id: string, state: WorkspaceMemberStateDto): WorkspaceRunMemberDto => ({
  memberId: id,
  projectId: 'p',
  projectName: 'P',
  actionId: 'a',
  actionName: 'Run',
  layer: 0,
  state,
  executionId: null,
  blockedBy: [],
  reason: null,
  attempt: 0,
  maxAttempts: 1,
  nextRetryAt: null,
  startedAt: null,
  endedAt: null,
  tolerated: false,
  overridden: false,
  updatedAt: 1,
});

const wsRun = (
  id: string,
  status: WorkspaceRunDto['status'],
  members: WorkspaceMemberStateDto[],
  patch: Partial<WorkspaceRunDto> = {},
): WorkspaceRunDto => ({
  id,
  workspaceId: 'w1',
  operation: 'start',
  status,
  startedAt: 1000,
  finishedAt: status === 'in_progress' ? null : 2000,
  scope: null,
  resumeOf: null,
  summary: {
    total: 0,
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
  graphRevision: 1,
  members: members.map((state, index) => member(`m${index}`, state)),
  ...patch,
});

const flowRun = (id: string, state: WorkflowRunDto['state'], patch: Partial<WorkflowRunDto> = {}) =>
  ({
    id,
    workflowId: 'f1',
    workflowName: 'Build all',
    projectId: null,
    trigger: 'manual',
    state,
    error: null,
    queuedAt: 500,
    startedAt: 600,
    endedAt: state === 'running' || state === 'queued' ? null : 900,
    ...patch,
  }) satisfies WorkflowRunDto;

describe('progress', () => {
  it('counts workspace members that are no longer waiting or in motion', () => {
    const progress = workspaceProgress(
      wsRun('r', 'in_progress', ['running', 'starting', 'pending', 'failed']),
    );
    expect(progress).toEqual({ done: 2, total: 4, unit: 'member' });
    expect(progressText(progress)).toBe('2/4 member đã xử lý');
    expect(progressPercent(progress)).toBe(50);
    expect(progressPercent({ done: 0, total: 0, unit: 'node' })).toBe(0);
  });

  it('counts workflow nodes that are not pending/running, and has none before the detail loads', () => {
    const detail = {
      definition: { nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], edges: [] },
      nodes: [
        { nodeId: 'a', state: 'succeeded' },
        { nodeId: 'b', state: 'running' },
      ],
    } as unknown as WorkflowRunDetailDto;
    expect(workflowProgress(detail)).toEqual({ done: 1, total: 3, unit: 'node' });
    expect(workflowProgress(undefined)).toBeNull();
  });
});

describe('mergeTasks', () => {
  const now = 10_000_000;
  const items = [
    ...workspaceTasks(
      [{ id: 'w1', name: 'fullstack' }],
      new Map([
        [
          'w1',
          [
            wsRun('r-active', 'in_progress', ['running', 'pending'], { startedAt: now - 1000 }),
            wsRun('r-recent', 'completed', ['running'], { finishedAt: now - 60_000 }),
            wsRun('r-old', 'completed', ['running'], { finishedAt: now - 3_600_000 }),
          ],
        ],
      ]),
    ),
    ...workflowTasks(
      [
        flowRun('f-run', 'running', { startedAt: now - 500 }),
        flowRun('f-queued', 'queued', { startedAt: null, queuedAt: now - 200 }),
        flowRun('f-done', 'succeeded', { endedAt: now - 120_000 }),
      ],
      new Map(),
    ),
  ];

  it('lists active tasks newest first and only the recently finished ones after them', () => {
    const { active, recent } = mergeTasks(items, now);
    expect(active.map((i) => i.key)).toEqual([
      'workflow:f-queued',
      'workflow:f-run',
      'workspace:r-active',
    ]);
    expect(recent.map((i) => i.key)).toEqual(['workspace:r-recent', 'workflow:f-done']);
  });

  it('caps the recent rows', () => {
    expect(mergeTasks(items, now, 3_600_000 * 24, 1).recent).toHaveLength(1);
  });

  it('keeps the workspace id for linking and the run id for cancelling', () => {
    const task = items.find((i) => i.key === 'workspace:r-active');
    expect(task).toMatchObject({
      subjectId: 'w1',
      runId: 'r-active',
      name: 'fullstack',
      active: true,
    });
  });
});

describe('terminals probe', () => {
  it('treats 404/405/501 as "not available", other errors as real failures', () => {
    expect(isTerminalsUnavailable(new ApiClientError(404, 'NOT_FOUND', 'x'))).toBe(true);
    expect(isTerminalsUnavailable(new ApiClientError(501, 'INTERNAL_ERROR', 'x'))).toBe(true);
    expect(isTerminalsUnavailable(new ApiClientError(500, 'INTERNAL_ERROR', 'x'))).toBe(false);
    expect(isTerminalsUnavailable(new Error('network'))).toBe(false);
  });

  it('accepts the contract shape, a bare array and garbage', () => {
    const session = { id: 't1', name: 'bash', cwd: '/w', state: 'running' };
    expect(normalizeSessions({ sessions: [session, { nope: 1 }] })).toHaveLength(1);
    expect(normalizeSessions([session])).toHaveLength(1);
    expect(normalizeSessions(null)).toEqual([]);
  });

  it('maps session states onto process status keys', () => {
    expect(terminalStatusKey('running')).toBe('Running');
    expect(terminalStatusKey('lost')).toBe('Orphan');
    expect(terminalStatusKey('closed')).toBe('Stopped');
  });
});
