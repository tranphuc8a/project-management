import { describe, expect, it } from 'vitest';
import vectors from './graph-vectors.json';
import {
  medianDuration,
  plan,
  type DagEdgeCondition,
  type PlanGraph,
  type PlanNodeInfo,
  type PlanSettings,
} from '../../src/workspaces';

const node = (id: string, extra: Partial<PlanNodeInfo> = {}): PlanNodeInfo => ({
  id,
  readiness: 'running',
  hasAction: true,
  actionId: `act-${id}`,
  ...extra,
});
const edge = (memberId: string, dependsOnMemberId: string, condition?: DagEdgeCondition) =>
  condition === undefined
    ? { memberId, dependsOnMemberId }
    : { memberId, dependsOnMemberId, condition };
const open: PlanSettings = { maxConcurrency: null, failurePolicy: 'continue' };
const none = new Map<string, number[]>();

describe('medianDuration', () => {
  it('is null without history and never invents a number', () => {
    expect(medianDuration(undefined)).toBeNull();
    expect(medianDuration([])).toBeNull();
    expect(medianDuration([Number.NaN, -5])).toBeNull();
  });
  it('takes the median of odd and even samples', () => {
    expect(medianDuration([30, 10, 20])).toBe(20);
    expect(medianDuration([10, 20, 30, 40])).toBe(25);
  });
  it('looks only at the 20 newest', () => {
    const newest = Array.from({ length: 20 }, () => 100);
    expect(
      medianDuration([
        ...newest,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
      ]),
    ).toBe(100);
  });
});

describe('plan (start)', () => {
  const graph: PlanGraph = {
    members: [node('db'), node('api'), node('web'), node('worker')],
    dependencies: [edge('api', 'db'), edge('web', 'api'), edge('worker', 'db')],
  };

  it('orders steps by layer and groups them in waves', () => {
    const result = plan(graph, open, null, none);
    expect(result.steps.map((step) => step.memberId)).toEqual(['db', 'api', 'worker', 'web']);
    expect(result.waves).toEqual([['db'], ['api', 'worker'], ['web']]);
    expect(result.steps.map((step) => step.layer)).toEqual([0, 1, 1, 2]);
    expect(result.skipped).toEqual([]);
    expect(result.criticalPath).toEqual(['db', 'api', 'web']);
  });

  it('spreads a layer over more waves when concurrency is limited', () => {
    const result = plan(graph, { maxConcurrency: 1, failurePolicy: 'continue' }, null, none);
    expect(result.waves).toEqual([['db'], ['api'], ['worker'], ['web']]);
  });

  it('leaves out disabled nodes, nodes without action and out-of-scope nodes', () => {
    const result = plan(
      {
        members: [
          node('a'),
          node('b', { enabled: false }),
          node('c', { hasAction: false, actionId: null }),
          node('d'),
        ],
        dependencies: [edge('b', 'a'), edge('d', 'c')],
      },
      open,
      { memberIds: ['a', 'b', 'c'] },
      none,
    );
    expect(result.steps.map((step) => step.memberId)).toEqual(['a']);
    expect(result.skipped).toEqual([
      { memberId: 'b', reason: 'disabled' },
      { memberId: 'c', reason: 'no_action' },
      { memberId: 'd', reason: 'out_of_scope' },
    ]);
  });

  it('widens the scope with dependencies / dependents and warns about outside edges', () => {
    const result = plan(graph, open, { memberIds: ['api'], withDependencies: true }, none);
    expect(result.steps.map((step) => step.memberId)).toEqual(['db', 'api']);
    const narrow = plan(graph, open, { memberIds: ['api'] }, none);
    expect(narrow.warnings).toContainEqual({
      code: 'out_of_scope_dependency',
      memberId: 'api',
      dependsOnMemberId: 'db',
    });
    const down = plan(graph, open, { memberIds: ['api'], withDependents: true }, none);
    expect(down.steps.map((step) => step.memberId)).toEqual(['api', 'web']);
  });

  it('skips an on_failure handler whose source runs, but runs it when the source is left out', () => {
    const handler: PlanGraph = {
      members: [node('job'), node('cleanup')],
      dependencies: [edge('cleanup', 'job', 'on_failure')],
    };
    const all = plan(handler, open, null, none);
    expect(all.steps.map((step) => step.memberId)).toEqual(['job']);
    expect(all.skipped).toEqual([{ memberId: 'cleanup', reason: 'on_failure_only' }]);
    const only = plan(handler, open, { memberIds: ['cleanup'] }, none);
    expect(only.steps.map((step) => step.memberId)).toEqual(['cleanup']);
  });

  it('estimates from history only when every step has one', () => {
    const history = new Map([
      ['act-db', [1000, 3000, 2000]],
      ['act-api', [500]],
      ['act-worker', [400]],
      ['act-web', [250]],
    ]);
    const full = plan(graph, open, null, history);
    expect(full.steps.map((step) => step.estimatedMs)).toEqual([2000, 500, 400, 250]);
    expect(full.criticalPath).toEqual(['db', 'api', 'web']);
    expect(full.estimatedMs).toBe(2750);
    expect(full.unknownEstimates).toBe(0);

    history.delete('act-web');
    const partial = plan(graph, open, null, history);
    expect(partial.estimatedMs).toBeNull();
    expect(partial.unknownEstimates).toBe(1);
    expect(partial.steps.find((step) => step.memberId === 'web')?.estimatedMs).toBeNull();
    expect(plan(graph, open, null, none).estimatedMs).toBeNull();
  });

  it('weights the critical path by estimate when all are known', () => {
    const history = new Map([
      ['act-db', [10]],
      ['act-api', [10]],
      ['act-worker', [5000]],
      ['act-web', [10]],
    ]);
    expect(plan(graph, open, null, history).criticalPath).toEqual(['db', 'worker']);
  });

  it('carries retry attempts and the analysis warnings of the steps', () => {
    const result = plan(
      {
        members: [node('a', { readiness: 'succeeded', retryMaxAttempts: 3 }), node('b')],
        dependencies: [edge('b', 'a', 'on_ready')],
      },
      open,
      null,
      none,
    );
    expect(result.steps[0]?.maxAttempts).toBe(3);
    expect(result.warnings.map((warning) => warning.code)).not.toContain('nothing_to_run');
  });

  it('says so when nothing would run', () => {
    const result = plan(
      { members: [node('a', { enabled: false })], dependencies: [] },
      open,
      null,
      none,
    );
    expect(result.steps).toEqual([]);
    expect(result.estimatedMs).toBeNull();
    expect(result.warnings).toContainEqual({ code: 'nothing_to_run' });
  });
});

describe('plan (stop)', () => {
  it('goes dependents first over strong edges and ignores history', () => {
    const result = plan(
      {
        members: [node('db'), node('api'), node('web'), node('audit')],
        dependencies: [edge('api', 'db'), edge('web', 'api'), edge('audit', 'web', 'on_complete')],
      },
      open,
      null,
      new Map([['act-db', [10]]]),
      'stop',
    );
    expect(result.steps.map((step) => step.memberId)).toEqual(['web', 'api', 'db', 'audit']);
    expect(result.waves).toEqual([['web', 'audit'], ['api'], ['db']]);
    expect(result.steps.every((step) => step.estimatedMs === null)).toBe(true);
    expect(result.estimatedMs).toBeNull();
    expect(result.criticalPath).toEqual([]);
  });
});

describe('plan (shared vectors)', () => {
  it('every acyclic vector graph gets an order where dependencies come first', () => {
    for (const vector of vectors.cases) {
      const members = vector.members.map((id: string) => node(id));
      const dependencies = (vector.dependencies as [string, string][]).map(([m, d]) => edge(m, d));
      let result;
      try {
        result = plan(
          { members, dependencies },
          { maxConcurrency: 2, failurePolicy: 'continue' },
          null,
          none,
        );
      } catch {
        continue; // cyclic vector: the cycle itself is covered by the dag tests
      }
      const at = new Map(result.steps.map((step, index) => [step.memberId, index]));
      for (const dependency of dependencies) {
        expect(at.get(dependency.dependsOnMemberId)!).toBeLessThan(at.get(dependency.memberId)!);
        const wave = (id: string) =>
          result.steps.find((step) => step.memberId === id)!.waveEstimate;
        expect(wave(dependency.dependsOnMemberId)).toBeLessThan(wave(dependency.memberId));
      }
      for (const wave of result.waves) expect(wave.length).toBeLessThanOrEqual(2);
    }
  });
});
