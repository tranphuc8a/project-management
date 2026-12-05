import { describe, expect, it } from 'vitest';
import {
  contextFromLive,
  contextFromRunMember,
  contextFromView,
  contextKey,
} from '../../../../src/screens/workspaces/graph/detail/action-context';
import { EMPTY_VIEW } from '../../../../src/screens/workspaces/graph/node-state';
import { run, runMember } from '../fixtures';

const input = { latestRunId: 'run-1', activeRunId: 'run-1', hasAction: true };

describe('action context builders', () => {
  it('a canvas view in the newest run is bound to it', () => {
    const header = { id: 'run-1', status: 'in_progress', operation: 'start' } as const;
    const ctx = contextFromView(
      { ...EMPTY_VIEW, state: 'failed', source: 'run', executionId: 'e1' },
      header,
      input,
    );
    expect(ctx).toMatchObject({
      state: 'failed',
      source: 'run',
      executionId: 'e1',
      hasAction: true,
      run: { id: 'run-1', isLatest: true, status: 'in_progress', operation: 'start' },
      activeRunId: 'run-1',
    });
  });

  it('a run that is not the newest says so', () => {
    const ctx = contextFromRunMember(runMember('api', 'failed'), run('old', []), {
      ...input,
      latestRunId: 'run-2',
      activeRunId: null,
    });
    expect(ctx.run?.isLatest).toBe(false);
    expect(ctx.source).toBe('run');
  });

  it('the live status has no run', () => {
    const ctx = contextFromLive({ state: 'running', executionId: 'e2' }, input);
    expect(ctx).toMatchObject({ source: 'live', run: null, executionId: 'e2' });
  });

  it('the key changes with anything that decides the menu and with nothing else', () => {
    const a = contextFromLive({ state: 'running', executionId: 'e2' }, input);
    const same = contextFromLive({ state: 'running', executionId: 'e2' }, { ...input });
    const other = contextFromLive({ state: 'idle', executionId: 'e2' }, input);
    const busy = contextFromLive(
      { state: 'running', executionId: 'e2' },
      { ...input, activeRunId: null },
    );
    expect(contextKey(a)).toBe(contextKey(same));
    expect(contextKey(a)).not.toBe(contextKey(other));
    expect(contextKey(a)).not.toBe(contextKey(busy));
  });
});
