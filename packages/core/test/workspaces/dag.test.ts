import { describe, expect, it } from 'vitest';
import vectors from './graph-vectors.json';
import {
  analyzeWorkspaceGraph,
  criticalPath,
  DependencyCycleError,
  InvalidConditionError,
  isStrongCondition,
  SelfDependencyError,
  strongSubgraph,
  validateWorkspaceGraph,
  wouldCreateCycle,
  type DagEdgeCondition,
  type GraphNodeInfo,
  type WorkspaceGraph,
} from '../../src/workspaces';

const edge = (memberId: string, dependsOnMemberId: string, condition?: DagEdgeCondition) =>
  condition === undefined
    ? { memberId, dependsOnMemberId }
    : { memberId, dependsOnMemberId, condition };

const node = (id: string, extra: Partial<GraphNodeInfo> = {}): GraphNodeInfo => ({
  id,
  readiness: 'running',
  hasAction: true,
  ...extra,
});

describe('wouldCreateCycle (shared vectors)', () => {
  for (const testCase of vectors.cases) {
    const graph: WorkspaceGraph = {
      members: testCase.members,
      dependencies: testCase.dependencies.map(([memberId, dependsOnMemberId]) =>
        edge(memberId as string, dependsOnMemberId as string),
      ),
    };
    for (const candidate of testCase.candidates) {
      const label = `${testCase.name}: ${candidate.memberId} depends on ${candidate.dependsOnMemberId}`;
      it(label, () => {
        expect(wouldCreateCycle(graph, candidate.memberId, candidate.dependsOnMemberId)).toEqual(
          candidate.cycle,
        );
      });
      it(`${label} agrees with validateWorkspaceGraph`, () => {
        const next: WorkspaceGraph = {
          members: graph.members,
          dependencies: [
            ...graph.dependencies,
            edge(candidate.memberId, candidate.dependsOnMemberId),
          ],
        };
        if (candidate.cycle === null) {
          expect(() => validateWorkspaceGraph(next)).not.toThrow();
        } else if (candidate.memberId === candidate.dependsOnMemberId) {
          expect(() => validateWorkspaceGraph(next)).toThrow(SelfDependencyError);
        } else {
          expect(() => validateWorkspaceGraph(next)).toThrow(DependencyCycleError);
        }
      });
    }
  }

  it('ignores unknown ids and handles a large graph quickly', () => {
    expect(wouldCreateCycle({ dependencies: [] }, 'x', 'y')).toBeNull();
    const members = Array.from({ length: 200 }, (_, index) => `n${index}`);
    const dependencies = members.slice(1).map((id, index) => edge(id, `n${index}`));
    const started = performance.now();
    expect(wouldCreateCycle({ dependencies }, 'n0', 'n199')).toHaveLength(201);
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe('edge conditions', () => {
  it('treats on_ready/on_success (and no condition) as strong, handlers as weak', () => {
    expect(isStrongCondition(undefined)).toBe(true);
    expect(isStrongCondition('on_ready')).toBe(true);
    expect(isStrongCondition('on_success')).toBe(true);
    expect(isStrongCondition('on_complete')).toBe(false);
    expect(isStrongCondition('on_failure')).toBe(false);
  });

  it('keeps only strong edges in the strong subgraph', () => {
    const graph: WorkspaceGraph = {
      members: ['a', 'b', 'c', 'd'],
      dependencies: [
        edge('b', 'a'),
        edge('c', 'b', 'on_success'),
        edge('d', 'c', 'on_failure'),
        edge('d', 'a', 'on_complete'),
      ],
    };
    expect(strongSubgraph(graph).dependencies).toEqual([
      edge('b', 'a'),
      edge('c', 'b', 'on_success'),
    ]);
  });

  it('rejects an unknown condition', () => {
    expect(() =>
      validateWorkspaceGraph({
        members: ['a', 'b'],
        dependencies: [{ memberId: 'b', dependsOnMemberId: 'a', condition: 'whenever' as never }],
      }),
    ).toThrow(InvalidConditionError);
  });
});

describe('criticalPath', () => {
  const graph: WorkspaceGraph = {
    members: ['db', 'cache', 'migrate', 'api', 'web', 'worker'],
    dependencies: [
      edge('migrate', 'db'),
      edge('api', 'migrate'),
      edge('api', 'cache'),
      edge('web', 'api'),
    ],
  };

  it('is the longest chain by default', () => {
    expect(criticalPath(graph)).toEqual(['db', 'migrate', 'api', 'web']);
  });

  it('follows weights', () => {
    expect(criticalPath(graph, new Map([['cache', 100]]))).toEqual(['cache', 'api', 'web']);
  });

  it('handles empty, single and independent members', () => {
    expect(criticalPath({ members: [], dependencies: [] })).toEqual([]);
    expect(criticalPath({ members: ['a'], dependencies: [] })).toEqual(['a']);
    expect(criticalPath({ members: ['a', 'b'], dependencies: [] })).toEqual(['a']);
  });

  it('throws for a cycle', () => {
    expect(() =>
      criticalPath({ members: ['a', 'b'], dependencies: [edge('a', 'b'), edge('b', 'a')] }),
    ).toThrow(DependencyCycleError);
  });
});

describe('analyzeWorkspaceGraph', () => {
  it('accepts a valid graph and returns its layers', () => {
    const result = analyzeWorkspaceGraph({
      members: [node('db'), node('api')],
      dependencies: [edge('api', 'db')],
    });
    expect(result).toMatchObject({
      valid: true,
      issues: [],
      warnings: [],
      layers: [['db'], ['api']],
    });
  });

  it('lists every structural problem at once', () => {
    const result = analyzeWorkspaceGraph({
      members: [node('a'), node('a'), node('b')],
      dependencies: [
        edge('b', 'b'),
        edge('b', 'ghost'),
        edge('a', 'b', 'whenever' as never),
        edge('a', 'b'),
        edge('a', 'b'),
      ],
    });
    expect(result.valid).toBe(false);
    expect(result.issues.map((issue) => issue.code).sort()).toEqual([
      'duplicate_dependency',
      'duplicate_dependency',
      'duplicate_member',
      'invalid_condition',
      'self_dependency',
      'unknown_member',
    ]);
    expect(result.layers).toEqual([]);
  });

  it('reports a cycle', () => {
    const result = analyzeWorkspaceGraph({
      members: [node('a'), node('b'), node('c')],
      dependencies: [edge('a', 'b'), edge('b', 'c'), edge('c', 'a')],
    });
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual([{ code: 'cycle', cycle: ['a', 'b', 'c', 'a'] }]);
  });

  it('agrees with validateWorkspaceGraph on acceptance', () => {
    const graphs: WorkspaceGraph[] = [
      { members: ['a', 'b'], dependencies: [edge('b', 'a')] },
      { members: ['a', 'b'], dependencies: [edge('b', 'a'), edge('a', 'b')] },
      { members: ['a'], dependencies: [edge('a', 'a')] },
    ];
    for (const graph of graphs) {
      const analysis = analyzeWorkspaceGraph({
        members: graph.members.map((id) => node(id)),
        dependencies: graph.dependencies,
      });
      let accepted = true;
      try {
        validateWorkspaceGraph(graph);
      } catch {
        accepted = false;
      }
      expect(analysis.valid).toBe(accepted);
    }
  });

  it('warns without blocking', () => {
    const result = analyzeWorkspaceGraph({
      members: [
        node('svc'),
        node('job', { readiness: 'succeeded' }),
        node('cleanup', { hasAction: false }),
        node('flaky', { retryMaxAttempts: 3, actionMaxAttempts: 2 }),
        node('off', { hasAction: false, enabled: false }),
      ],
      dependencies: [
        edge('cleanup', 'svc', 'on_complete'),
        edge('flaky', 'job', 'on_success'),
        edge('off', 'svc', 'on_failure'),
      ],
    });
    expect(result.valid).toBe(true);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        { code: 'no_action', memberId: 'cleanup' },
        {
          code: 'retry_multiplies_action_attempts',
          memberId: 'flaky',
          params: { attempts: 3, actionAttempts: 2, total: 6 },
        },
        {
          code: 'edge_waits_for_exit',
          memberId: 'cleanup',
          dependsOnMemberId: 'svc',
          params: { condition: 'on_complete' },
        },
      ]),
    );
    expect(
      result.warnings.filter((warning) => warning.memberId === 'off').map((w) => w.code),
    ).toEqual(['edge_waits_for_exit']);
    expect(
      result.warnings.some((w) => w.code === 'edge_waits_for_exit' && w.memberId === 'flaky'),
    ).toBe(false);
  });
});
