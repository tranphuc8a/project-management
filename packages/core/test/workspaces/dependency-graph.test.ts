import { describe, expect, it } from 'vitest';
import {
  blockedBy,
  dependenciesOf,
  dependentsOf,
  DependencyCycleError,
  DuplicateDependencyError,
  DuplicateMemberError,
  findDependencyCycle,
  SelfDependencyError,
  startOrder,
  stopLayers,
  stopOrder,
  topologicalLayers,
  UnknownMemberError,
  validateWorkspaceGraph,
  WorkspaceGraphError,
  type WorkspaceGraph,
} from '../../src/workspaces';

const edge = (memberId: string, dependsOnMemberId: string) => ({ memberId, dependsOnMemberId });

/** db <- api <- web, cache <- api (diamond-ish), worker independent. */
const stack: WorkspaceGraph = {
  members: ['web', 'api', 'db', 'cache', 'worker'],
  dependencies: [edge('web', 'api'), edge('api', 'db'), edge('api', 'cache')],
};

/** a <- b, a <- c, b <- d, c <- d (diamond). */
const diamond: WorkspaceGraph = {
  members: ['d', 'c', 'b', 'a'],
  dependencies: [edge('b', 'a'), edge('c', 'a'), edge('d', 'b'), edge('d', 'c')],
};

describe('validateWorkspaceGraph', () => {
  it('accepts empty, single and acyclic graphs', () => {
    expect(() => validateWorkspaceGraph({ members: [], dependencies: [] })).not.toThrow();
    expect(() => validateWorkspaceGraph({ members: ['a'], dependencies: [] })).not.toThrow();
    expect(() => validateWorkspaceGraph(stack)).not.toThrow();
    expect(() => validateWorkspaceGraph(diamond)).not.toThrow();
  });

  it('rejects a self reference', () => {
    const graph = { members: ['a'], dependencies: [edge('a', 'a')] };
    expect(() => validateWorkspaceGraph(graph)).toThrow(SelfDependencyError);
  });

  it('rejects an edge to a member outside the workspace on either side', () => {
    const missingTarget = { members: ['a'], dependencies: [edge('a', 'outside')] };
    const missingSource = { members: ['a'], dependencies: [edge('outside', 'a')] };
    expect(() => validateWorkspaceGraph(missingTarget)).toThrow(UnknownMemberError);
    expect(() => validateWorkspaceGraph(missingSource)).toThrow(/outside/);
  });

  it('rejects duplicate members and duplicate edges', () => {
    expect(() => validateWorkspaceGraph({ members: ['a', 'a'], dependencies: [] })).toThrow(
      DuplicateMemberError,
    );
    const twice = { members: ['a', 'b'], dependencies: [edge('a', 'b'), edge('a', 'b')] };
    expect(() => validateWorkspaceGraph(twice)).toThrow(DuplicateDependencyError);
  });

  it('names the cycle in the error', () => {
    const graph = {
      members: ['a', 'b', 'c', 'free'],
      dependencies: [edge('a', 'b'), edge('b', 'c'), edge('c', 'a')],
    };
    let error: unknown;
    try {
      validateWorkspaceGraph(graph);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DependencyCycleError);
    expect(error).toBeInstanceOf(WorkspaceGraphError);
    const cycle = (error as DependencyCycleError).cycle;
    expect(cycle[0]).toBe(cycle[cycle.length - 1]);
    expect([...cycle].slice(0, -1).sort()).toEqual(['a', 'b', 'c']);
    expect((error as Error).message).toContain(cycle.join(' -> '));
  });

  it('finds a two-member cycle and reports null for acyclic graphs', () => {
    const graph = { members: ['a', 'b'], dependencies: [edge('a', 'b'), edge('b', 'a')] };
    expect(findDependencyCycle(graph)).toEqual(['a', 'b', 'a']);
    expect(findDependencyCycle(stack)).toBeNull();
  });
});

describe('topologicalLayers / startOrder / stopOrder', () => {
  it('groups independent members in the same layer, dependencies first', () => {
    expect(topologicalLayers(stack)).toEqual([['db', 'cache', 'worker'], ['api'], ['web']]);
  });

  it('handles a diamond: both middle members start together after the root', () => {
    expect(topologicalLayers(diamond)).toEqual([['a'], ['c', 'b'], ['d']]);
  });

  it('puts a member after its deepest dependency, not its shallowest', () => {
    const graph = {
      members: ['top', 'mid', 'base'],
      dependencies: [edge('top', 'base'), edge('top', 'mid'), edge('mid', 'base')],
    };
    expect(topologicalLayers(graph)).toEqual([['base'], ['mid'], ['top']]);
  });

  it('returns no layers for an empty graph and one layer for a single or edgeless graph', () => {
    expect(topologicalLayers({ members: [], dependencies: [] })).toEqual([]);
    expect(topologicalLayers({ members: ['only'], dependencies: [] })).toEqual([['only']]);
    expect(topologicalLayers({ members: ['x', 'y'], dependencies: [] })).toEqual([['x', 'y']]);
  });

  it('refuses a cyclic graph', () => {
    const graph = { members: ['a', 'b'], dependencies: [edge('a', 'b'), edge('b', 'a')] };
    expect(() => topologicalLayers(graph)).toThrow(DependencyCycleError);
    expect(() => startOrder(graph)).toThrow(DependencyCycleError);
  });

  it('start order lists every dependency before its dependents', () => {
    const order = startOrder(stack);
    expect([...order].sort()).toEqual([...stack.members].sort());
    for (const { memberId, dependsOnMemberId } of stack.dependencies) {
      expect(order.indexOf(dependsOnMemberId)).toBeLessThan(order.indexOf(memberId));
    }
  });

  it('stop order is the reverse of the start order and dependents precede dependencies', () => {
    expect(stopOrder(stack)).toEqual([...startOrder(stack)].reverse());
    const order = stopOrder(stack);
    for (const { memberId, dependsOnMemberId } of stack.dependencies) {
      expect(order.indexOf(memberId)).toBeLessThan(order.indexOf(dependsOnMemberId));
    }
    expect(stopLayers(stack)).toEqual([['web'], ['api'], ['db', 'cache', 'worker']]);
  });
});

describe('dependenciesOf / dependentsOf', () => {
  it('returns direct neighbours by default and the closure when transitive', () => {
    expect(dependenciesOf(stack, 'web')).toEqual(['api']);
    expect(dependenciesOf(stack, 'web', { transitive: true })).toEqual(['api', 'db', 'cache']);
    expect(dependentsOf(stack, 'db')).toEqual(['api']);
    expect(dependentsOf(stack, 'db', { transitive: true })).toEqual(['web', 'api']);
    expect(dependentsOf(stack, 'worker', { transitive: true })).toEqual([]);
  });

  it('does not repeat members reachable through two paths', () => {
    expect(dependentsOf(diamond, 'a', { transitive: true })).toEqual(['d', 'c', 'b']);
  });

  it('rejects an unknown member', () => {
    expect(() => dependentsOf(stack, 'nope')).toThrow(UnknownMemberError);
  });
});

describe('blockedBy', () => {
  it('blocks transitive dependents of a failed member and leaves the rest alone', () => {
    const blocked = blockedBy(stack, ['db']);
    expect([...blocked.entries()]).toEqual([
      ['web', ['db']],
      ['api', ['db']],
    ]);
    expect(blocked.has('cache')).toBe(false);
    expect(blocked.has('worker')).toBe(false);
    expect(blocked.has('db')).toBe(false);
  });

  it('lists every failed blocker and never marks a failed member as blocked', () => {
    const blocked = blockedBy(diamond, ['b', 'a']);
    expect([...blocked.entries()]).toEqual([
      ['d', ['b', 'a']],
      ['c', ['a']],
    ]);
  });

  it('returns nothing when nothing failed or the failed member has no dependents', () => {
    expect(blockedBy(stack, []).size).toBe(0);
    expect(blockedBy(stack, ['web']).size).toBe(0);
  });

  it('rejects an unknown failed member', () => {
    expect(() => blockedBy(stack, ['nope'])).toThrow(UnknownMemberError);
  });
});
