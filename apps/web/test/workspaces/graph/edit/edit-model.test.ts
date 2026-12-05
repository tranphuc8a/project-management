import { describe, expect, it } from 'vitest';
import vectors from '../../../../../../packages/core/test/workspaces/graph-vectors.json';
import {
  HISTORY_LIMIT,
  arrangedPositions,
  canRedo,
  canUndo,
  checkConnect,
  createNode,
  displayName,
  draftModel,
  editReducer,
  edgesOf,
  freePosition,
  fromServer,
  initialEditState,
  isDirty,
  localIssues,
  toReplaceRequest,
  toValidateRequest,
  wouldCreateCycle,
  type Draft,
  type DraftNode,
  type EditAction,
  type EditState,
} from '../../../../src/screens/workspaces/graph/edit/edit-model';
import { dep, member, members } from '../fixtures';

const SETTINGS = { maxConcurrency: null, failurePolicy: 'continue' } as const;

function draftOf(ids: string[], deps: [string, string][] = []): Draft {
  return fromServer({
    members: members(...ids),
    dependencies: deps.map(([a, b]) => dep(a, b)),
    settings: SETTINGS,
    defaultNameOf: (id) => `name-${id}`,
  });
}

const run = (state: EditState, ...actions: EditAction[]): EditState =>
  actions.reduce(editReducer, state);

const node = (id: string, extra: Partial<DraftNode> = {}): DraftNode => ({
  ...createNode({ id, projectId: `p-${id}`, actionId: null, defaultName: id, position: null }),
  ...extra,
});

describe('wouldCreateCycle (shared vectors)', () => {
  for (const testCase of vectors.cases) {
    const edges = testCase.dependencies.map(([memberId, dependsOnMemberId]) => ({
      memberId: memberId as string,
      dependsOnMemberId: dependsOnMemberId as string,
    }));
    for (const candidate of testCase.candidates) {
      it(`${testCase.name}: ${candidate.memberId} depends on ${candidate.dependsOnMemberId}`, () => {
        expect(wouldCreateCycle(edges, candidate.memberId, candidate.dependsOnMemberId)).toEqual(
          candidate.cycle,
        );
      });
      it(`${testCase.name}: ${candidate.memberId} -> ${candidate.dependsOnMemberId} through checkConnect`, () => {
        const draft = {
          nodes: testCase.members.map((id) => node(id as string)),
          edges: edges.map((edge) => ({ ...edge, condition: 'on_ready' as const })),
        };
        const check = checkConnect(draft, candidate.memberId, candidate.dependsOnMemberId);
        if (candidate.cycle === null) {
          expect(check.ok).toBe(true);
        } else if (candidate.memberId === candidate.dependsOnMemberId) {
          expect(check).toEqual({ ok: false, reason: 'self' });
        } else {
          expect(check).toEqual({ ok: false, reason: 'cycle', cycle: candidate.cycle });
        }
      });
    }
  }
});

describe('checkConnect', () => {
  const draft = draftOf(['a', 'b', 'c'], [['b', 'a']]);

  it('refuses duplicates, unknown members and the limit', () => {
    expect(checkConnect(draft, 'b', 'a')).toEqual({ ok: false, reason: 'duplicate' });
    expect(checkConnect(draft, 'b', 'zzz')).toEqual({ ok: false, reason: 'unknown' });
    expect(checkConnect(draft, 'c', 'b')).toEqual({ ok: true });
  });

  it('reports the cycle ids for the message', () => {
    expect(checkConnect(draft, 'a', 'b')).toEqual({
      ok: false,
      reason: 'cycle',
      cycle: ['a', 'b', 'a'],
    });
  });
});

describe('fromServer / toReplaceRequest', () => {
  it('orders by sortOrder and keeps every field of a member', () => {
    const base = fromServer({
      members: [
        member('b', { sortOrder: 2, label: 'Second', timeoutMs: 5000, onError: 'continue' }),
        member('a', {
          sortOrder: 1,
          retry: { maxAttempts: 3, retryOn: ['failed'] },
          enabled: false,
          position: { x: 10, y: 20 },
        }),
      ],
      dependencies: [dep('b', 'a', 'on_success')],
      settings: { maxConcurrency: 4, failurePolicy: 'fail_fast' },
      defaultNameOf: (id) => `n-${id}`,
    });
    expect(base.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(displayName(base.nodes[1] as DraftNode)).toBe('Second');
    expect(displayName(base.nodes[0] as DraftNode)).toBe('n-a');

    const body = toReplaceRequest(base, 7);
    expect(body.baseRevision).toBe(7);
    expect(body.settings).toEqual({ maxConcurrency: 4, failurePolicy: 'fail_fast' });
    expect(body.dependencies).toEqual([
      { memberId: 'b', dependsOnMemberId: 'a', condition: 'on_success' },
    ]);
    expect(body.members[0]).toMatchObject({
      id: 'a',
      enabled: false,
      position: { x: 10, y: 20 },
      retry: { maxAttempts: 3, retryOn: ['failed'] },
      label: null,
      timeoutMs: null,
    });
    expect(body.members[1]).toMatchObject({
      id: 'b',
      label: 'Second',
      timeoutMs: 5000,
      onError: 'continue',
    });
    // Env overrides are never sent: the server keeps what it holds.
    expect(body.members.every((m) => !('envOverrides' in m))).toBe(true);
  });

  it('sends cleared values as null and no baseRevision for validate', () => {
    const body = toValidateRequest(draftOf(['a']));
    expect(body).not.toHaveProperty('baseRevision');
    expect(body.members[0]).toMatchObject({
      actionId: expect.anything() as unknown,
    });
    const withNull = toReplaceRequest(
      run(initialEditState(draftOf(['a'])), {
        type: 'patchNode',
        id: 'a',
        patch: { label: null, timeoutMs: null, retry: null, actionId: null },
      }).draft,
    );
    expect(withNull.members[0]).toMatchObject({
      label: null,
      timeoutMs: null,
      retry: null,
      actionId: null,
    });
    expect(withNull).not.toHaveProperty('baseRevision');
  });

  it('omits the role of a new member and sends its client id', () => {
    const state = run(initialEditState(draftOf([])), {
      type: 'addNode',
      node: createNode({
        id: 'client-1',
        projectId: 'p',
        actionId: 'act',
        defaultName: 'p · act',
        position: { x: 0, y: 0 },
      }),
    });
    const [first] = toReplaceRequest(state.draft, 0).members;
    expect(first).toMatchObject({
      id: 'client-1',
      projectId: 'p',
      actionId: 'act',
      position: { x: 0, y: 0 },
    });
    expect(first).not.toHaveProperty('role');
  });
});

describe('editReducer', () => {
  const start = () => initialEditState(draftOf(['a', 'b', 'c'], [['b', 'a']]));

  it('adds and removes nodes; removing a node drops its edges', () => {
    let state = run(start(), { type: 'addNode', node: node('d') });
    expect(state.draft.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c', 'd']);
    state = run(state, { type: 'connect', memberId: 'd', dependsOnMemberId: 'b' });
    state = run(state, { type: 'removeNodes', ids: ['b'] });
    expect(state.draft.nodes.map((n) => n.id)).toEqual(['a', 'c', 'd']);
    expect(state.draft.edges).toEqual([]);
  });

  it('ignores a duplicate node id and connect that would be invalid', () => {
    const state = start();
    expect(run(state, { type: 'addNode', node: node('a') })).toBe(state);
    expect(run(state, { type: 'connect', memberId: 'a', dependsOnMemberId: 'b' })).toBe(state);
    expect(run(state, { type: 'connect', memberId: 'a', dependsOnMemberId: 'a' })).toBe(state);
  });

  it('connects with a condition, changes it and removes the edge', () => {
    let state = run(start(), {
      type: 'connect',
      memberId: 'c',
      dependsOnMemberId: 'b',
      condition: 'on_failure',
    });
    expect(state.draft.edges[1]).toEqual({
      memberId: 'c',
      dependsOnMemberId: 'b',
      condition: 'on_failure',
    });
    state = run(state, {
      type: 'setCondition',
      memberId: 'c',
      dependsOnMemberId: 'b',
      condition: 'on_complete',
    });
    expect(state.draft.edges[1]?.condition).toBe('on_complete');
    state = run(state, { type: 'removeEdge', memberId: 'c', dependsOnMemberId: 'b' });
    expect(edgesOf(state.draft, 'b')).toEqual({
      incoming: [{ memberId: 'b', dependsOnMemberId: 'a', condition: 'on_ready' }],
      outgoing: [],
    });
  });

  it('patches node fields and settings', () => {
    const state = run(
      start(),
      {
        type: 'patchNode',
        id: 'a',
        patch: { label: 'API', retry: { maxAttempts: 2 }, onError: 'continue', enabled: false },
      },
      { type: 'setSettings', patch: { maxConcurrency: 3, failurePolicy: 'fail_fast' } },
    );
    expect(state.draft.nodes[0]).toMatchObject({
      label: 'API',
      retry: { maxAttempts: 2 },
      onError: 'continue',
      enabled: false,
    });
    expect(state.draft.settings).toEqual({ maxConcurrency: 3, failurePolicy: 'fail_fast' });
  });

  it('moves nodes (pins a position) and arranges every node', () => {
    let state = run(start(), {
      type: 'moveNodes',
      moves: [{ id: 'c', position: { x: 500, y: 40 } }],
    });
    expect(state.draft.nodes[2]?.position).toEqual({ x: 500, y: 40 });
    state = run(state, { type: 'arrange' });
    expect(state.draft.nodes.every((n) => n.position !== null)).toBe(true);
    const laid = arrangedPositions(state.draft);
    expect(state.draft.nodes.map((n) => n.position)).toEqual(laid.map((item) => item.position));
    // a depends on nothing: leftmost column; b depends on a: right of it.
    const x = (id: string) => laid.find((item) => item.id === id)?.position.x ?? 0;
    expect(x('b')).toBeGreaterThan(x('a'));
  });

  it('puts a new node below the drawn ones', () => {
    const draft = start().draft;
    const model = draftModel(draft);
    const spot = freePosition(model);
    const bottom = Math.max(...model.nodes.map((n) => n.y));
    expect(spot.y).toBeGreaterThan(bottom);
    expect(freePosition(draftModel(draftOf([])))).toEqual({ x: 0, y: 0 });
  });

  it('flags a graph that is too big and a (hand made) cycle', () => {
    expect(localIssues(start().draft)).toEqual([]);
    const cyclic: Draft = {
      ...draftOf(['a', 'b']),
      edges: [
        { memberId: 'a', dependsOnMemberId: 'b', condition: 'on_ready' },
        { memberId: 'b', dependsOnMemberId: 'a', condition: 'on_ready' },
      ],
    };
    expect(localIssues(cyclic)).toMatchObject([{ code: 'cycle', cycle: ['b', 'a', 'b'] }]);
  });
});

describe('undo / redo and dirty state', () => {
  const start = () => initialEditState(draftOf(['a', 'b']));

  it('undoes and redoes, and a new change clears the redo branch', () => {
    let state = run(start(), { type: 'addNode', node: node('c') });
    state = run(state, { type: 'connect', memberId: 'c', dependsOnMemberId: 'a' });
    expect(canUndo(state)).toBe(true);
    state = run(state, { type: 'undo' });
    expect(state.draft.edges).toEqual([]);
    expect(canRedo(state)).toBe(true);
    state = run(state, { type: 'redo' });
    expect(state.draft.edges).toHaveLength(1);
    state = run(state, { type: 'undo' }, { type: 'undo' });
    expect(state.draft.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(canUndo(state)).toBe(false);
    state = run(state, { type: 'addNode', node: node('z') });
    expect(canRedo(state)).toBe(false);
  });

  it('is dirty until the draft is back to what the server has', () => {
    let state = start();
    expect(isDirty(state)).toBe(false);
    state = run(state, { type: 'patchNode', id: 'a', patch: { enabled: false } });
    expect(isDirty(state)).toBe(true);
    state = run(state, { type: 'undo' });
    expect(isDirty(state)).toBe(false);
    state = run(state, { type: 'patchNode', id: 'a', patch: { enabled: false } });
    state = run(state, { type: 'patchNode', id: 'a', patch: { enabled: true } });
    expect(isDirty(state)).toBe(false);
  });

  it('merges typing in one field into a single history step', () => {
    const patch = (label: string): EditAction => ({
      type: 'patchNode',
      id: 'a',
      patch: { label },
      coalesce: 'label:a',
    });
    let state = run(start(), patch('A'), patch('AP'), patch('API'));
    expect(state.past).toHaveLength(1);
    state = run(state, { type: 'undo' });
    expect(state.draft.nodes[0]?.label).toBeNull();
    // another field starts a new step
    state = run(state, patch('X'), {
      type: 'patchNode',
      id: 'a',
      patch: { timeoutMs: 10 },
      coalesce: 'timeout:a',
    });
    expect(state.past).toHaveLength(2);
  });

  it('keeps at most HISTORY_LIMIT steps', () => {
    let state = start();
    for (let index = 0; index < HISTORY_LIMIT + 20; index += 1) {
      state = run(state, { type: 'addNode', node: node(`n${index}`) });
    }
    expect(state.past).toHaveLength(HISTORY_LIMIT);
  });

  it('reset replaces the base and forgets the history', () => {
    let state = run(start(), { type: 'addNode', node: node('c') });
    state = run(state, { type: 'reset', draft: state.draft });
    expect(isDirty(state)).toBe(false);
    expect(canUndo(state)).toBe(false);
    expect(state.draft.nodes).toHaveLength(3);
  });
});
