import { describe, expect, it } from 'vitest';
import type { WorkspaceRunStatusDto } from '@dwp/contracts';
import {
  affectedNodes,
  canRetryNow,
  cancelRunRequest,
  classifyActionError,
  needsConfirm,
  nodeActionRequest,
  nodeCommands,
  retryRunRequest,
  runMemberRequest,
  stopMemberRequest,
  transitiveDependents,
  type ActionContext,
  type NodeCommand,
} from '../../../../src/screens/workspaces/graph/detail/node-actions';
import type { NodeVisualState } from '../../../../src/screens/workspaces/graph/node-state';

function ctx(
  state: NodeVisualState,
  patch: Partial<ActionContext> & {
    status?: WorkspaceRunStatusDto;
    latest?: boolean;
  } = {},
): ActionContext {
  const { status = 'in_progress', latest = true, ...rest } = patch;
  return {
    state,
    source: 'run',
    executionId: null,
    hasAction: true,
    run: { id: 'r1', status, operation: 'start', isLatest: latest },
    activeRunId: status === 'in_progress' ? 'r1' : null,
    ...rest,
  };
}

const names = (c: ActionContext): NodeCommand[] => nodeCommands(c).map((item) => item.command);
const enabled = (c: ActionContext): NodeCommand[] =>
  nodeCommands(c)
    .filter((item) => item.enabled)
    .map((item) => item.command);
const NAV: NodeCommand[] = ['open_terminal', 'open_project', 'copy_id'];

describe('nodeCommands: the matrix of docs/design/15 §3.3 as the scheduler enforces it', () => {
  it('pending: only skip', () => {
    expect(names(ctx('pending'))).toEqual(['skip', ...NAV]);
  });

  it('queued: skip and cancel (and stop)', () => {
    expect(names(ctx('queued'))).toEqual(['cancel', 'skip', 'stop_member', ...NAV]);
  });

  it('starting and running: cancel and stop; output when there is an execution', () => {
    expect(names(ctx('starting'))).toEqual(['cancel', 'stop_member', ...NAV]);
    expect(names(ctx('running', { executionId: 'e1' }))).toEqual([
      'cancel',
      'stop_member',
      'open_output',
      ...NAV,
    ]);
  });

  it('retrying: retry now, cancel, skip, mark success, stop', () => {
    expect(names(ctx('retrying'))).toEqual([
      'retry_now',
      'cancel',
      'skip',
      'mark_success',
      'stop_member',
      ...NAV,
    ]);
  });

  it('failed in a finished run: retry, branch, skip, mark success and run again', () => {
    expect(names(ctx('failed', { status: 'failed', executionId: 'e1' }))).toEqual([
      'run',
      'run_with_dependencies',
      'run_with_dependents',
      'retry',
      'retry_branch',
      'skip',
      'mark_success',
      'open_output',
      ...NAV,
    ]);
  });

  it('blocked: skip, branch, run with neighbours but not alone', () => {
    const items = names(ctx('blocked', { status: 'partial' }));
    expect(items).toContain('skip');
    expect(items).toContain('retry_branch');
    expect(items).toContain('run_with_dependencies');
    expect(items).not.toContain('run');
    expect(items).not.toContain('mark_success');
  });

  it('skipped: run again and branch, nothing to skip', () => {
    const items = names(ctx('skipped', { status: 'completed' }));
    expect(items).toContain('run');
    expect(items).toContain('retry_branch');
    expect(items).not.toContain('skip');
  });

  it('succeeded: only run again (no retry, skip or mark success)', () => {
    const items = names(ctx('succeeded', { status: 'completed', executionId: 'e1' }));
    expect(items).toEqual([
      'run',
      'run_with_dependencies',
      'run_with_dependents',
      'open_output',
      ...NAV,
    ]);
  });

  it('a node not in a run (live state) can only be run, stopped or visited', () => {
    const idle = ctx('idle', { source: 'live', run: null, activeRunId: null });
    expect(names(idle)).toEqual(['run', 'run_with_dependencies', 'run_with_dependents', ...NAV]);
    const running = ctx('running', { source: 'live', run: null, activeRunId: null });
    expect(names(running)).toEqual(['stop_member', ...NAV]);
  });

  it('a stop run offers no node action', () => {
    const stopRun: ActionContext = {
      ...ctx('failed'),
      run: { id: 'r2', status: 'completed', operation: 'stop', isLatest: true },
      activeRunId: null,
    };
    expect(names(stopRun)).not.toContain('retry');
    expect(names(stopRun)).not.toContain('skip');
  });
});

describe('nodeCommands: switched off for now, with the reason', () => {
  const reasonOf = (c: ActionContext, command: NodeCommand) =>
    nodeCommands(c).find((item) => item.command === command)?.reason;

  it('an old run takes no node action', () => {
    const c = ctx('failed', { status: 'failed', latest: false });
    expect(reasonOf(c, 'retry')).toBe('oldRun');
    expect(reasonOf(c, 'skip')).toBe('oldRun');
    expect(enabled(c)).not.toContain('retry');
  });

  it('a cancelled run takes none either', () => {
    const c = ctx('failed', { status: 'cancelled' });
    expect(reasonOf(c, 'retry')).toBe('cancelled');
    expect(reasonOf(c, 'mark_success')).toBe('cancelled');
  });

  it('running a node while another run is active is busy; without an action it cannot run', () => {
    const busy = ctx('idle', { source: 'live', run: null, activeRunId: 'other' });
    expect(reasonOf(busy, 'run')).toBe('busy');
    const none = ctx('idle', { source: 'live', run: null, activeRunId: null, hasAction: false });
    expect(reasonOf(none, 'run')).toBe('noAction');
  });

  it('a branch retry waits for the run to end', () => {
    expect(reasonOf(ctx('failed', { status: 'in_progress' }), 'retry_branch')).toBe('runActive');
    expect(reasonOf(ctx('failed', { status: 'failed' }), 'retry_branch')).toBeUndefined();
  });

  it('a node of a finished run has no cancel (that is stopping the member)', () => {
    expect(names(ctx('running', { status: 'completed', activeRunId: null }))).not.toContain(
      'cancel',
    );
  });

  it('retry stays possible in a run in progress (it keeps that run)', () => {
    expect(enabled(ctx('failed', { status: 'in_progress' }))).toContain('retry');
  });

  it('every command that needs a dialog says so', () => {
    for (const command of ['skip', 'mark_success', 'stop_member', 'retry_branch'] as const) {
      expect(needsConfirm(command)).toBe(true);
    }
    for (const command of ['retry', 'retry_now', 'cancel', 'run'] as const) {
      expect(needsConfirm(command)).toBe(false);
    }
  });

  it('canRetryNow: failed or retrying in a live latest run only', () => {
    expect(canRetryNow(ctx('failed', { status: 'failed' }))).toBe(true);
    expect(canRetryNow(ctx('retrying'))).toBe(true);
    expect(canRetryNow(ctx('running'))).toBe(false);
    expect(canRetryNow(ctx('failed', { status: 'failed', latest: false }))).toBe(false);
  });
});

describe('payloads', () => {
  it('node actions carry a reason only for skip and mark_success', () => {
    expect(nodeActionRequest('retry', 'x')).toEqual({ action: 'retry' });
    expect(nodeActionRequest('retry_now')).toEqual({ action: 'retry_now' });
    expect(nodeActionRequest('cancel')).toEqual({ action: 'cancel' });
    expect(nodeActionRequest('skip', '  db fixed  ')).toEqual({
      action: 'skip',
      reason: 'db fixed',
    });
    expect(nodeActionRequest('mark_success', '   ')).toEqual({ action: 'mark_success' });
    expect(nodeActionRequest('mark_success', 'a'.repeat(900))?.reason).toHaveLength(500);
    expect(nodeActionRequest('run')).toBeNull();
  });

  it('run member bodies', () => {
    expect(runMemberRequest('run')).toEqual({});
    expect(runMemberRequest('run_with_dependencies')).toEqual({ withDependencies: true });
    expect(runMemberRequest('run_with_dependents')).toEqual({ withDependents: true });
    expect(runMemberRequest('skip')).toBeNull();
  });

  it('retry run bodies', () => {
    expect(retryRunRequest('retry_branch', 'api')).toEqual({ mode: 'branch', memberIds: ['api'] });
    expect(retryRunRequest('retry_failed')).toEqual({ mode: 'failed' });
    expect(retryRunRequest('retry_all')).toEqual({ mode: 'all' });
    expect(cancelRunRequest(true)).toEqual({ stopStarted: true });
    expect(stopMemberRequest()).toEqual({ cascade: true });
  });
});

describe('affected nodes', () => {
  // db <- api <- web, db <- worker, api <- alert
  const deps = [
    { memberId: 'api', dependsOnMemberId: 'db' },
    { memberId: 'web', dependsOnMemberId: 'api' },
    { memberId: 'worker', dependsOnMemberId: 'db' },
    { memberId: 'alert', dependsOnMemberId: 'api' },
  ];

  it('transitive dependents follow edges to the end, each once', () => {
    expect(transitiveDependents('db', deps).sort()).toEqual(['alert', 'api', 'web', 'worker']);
    expect(transitiveDependents('api', deps).sort()).toEqual(['alert', 'web']);
    expect(transitiveDependents('web', deps)).toEqual([]);
  });

  it('survives a cycle in bad data', () => {
    const cyclic = [
      { memberId: 'b', dependsOnMemberId: 'a' },
      { memberId: 'a', dependsOnMemberId: 'b' },
    ];
    expect(transitiveDependents('a', cyclic)).toEqual(['b']);
  });

  it('skip and stop reach every dependent; mark success the direct ones', () => {
    expect(affectedNodes('skip', 'api', deps, () => undefined).sort()).toEqual(['alert', 'web']);
    expect(affectedNodes('stop_member', 'db', deps, () => undefined)).toHaveLength(4);
    expect(affectedNodes('mark_success', 'db', deps, () => undefined).sort()).toEqual([
      'api',
      'worker',
    ]);
  });

  it('a branch retry leaves out what already succeeded', () => {
    const states: Record<string, NodeVisualState> = {
      alert: 'skipped',
      web: 'succeeded',
    };
    expect(affectedNodes('retry_branch', 'api', deps, (id) => states[id])).toEqual(['alert']);
  });

  it('a command with no reach has no affected nodes', () => {
    expect(affectedNodes('retry', 'api', deps, () => undefined)).toEqual([]);
  });
});

describe('classifyActionError', () => {
  it('sorts the failures of a node action', () => {
    expect(classifyActionError(409, 'WORKSPACE_NODE_ACTION_INVALID')).toBe('invalid_state');
    expect(classifyActionError(409, 'WORKSPACE_BUSY')).toBe('busy');
    expect(classifyActionError(409, 'ACTION_ALREADY_ACTIVE')).toBe('busy');
    expect(classifyActionError(404, 'WORKSPACE_RUN_NOT_FOUND')).toBe('gone');
    expect(classifyActionError(500, null)).toBe('other');
  });
});
