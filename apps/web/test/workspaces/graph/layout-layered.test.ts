import { describe, expect, it } from 'vitest';
import {
  countCrossings,
  layoutLayered,
  DEFAULT_LAYOUT,
} from '../../../src/screens/workspaces/graph/layout-layered';
import { wideGraph } from './fixtures';

describe('layoutLayered', () => {
  it('puts each layer in its own column, dependencies on the left', () => {
    const result = layoutLayered(
      [['db'], ['api', 'worker'], ['web']],
      [
        { from: 'db', to: 'api' },
        { from: 'db', to: 'worker' },
        { from: 'api', to: 'web' },
        { from: 'worker', to: 'web' },
      ],
    );
    const x = (id: string) => result.positions.get(id)?.x;
    const column = DEFAULT_LAYOUT.nodeWidth + DEFAULT_LAYOUT.gapX;
    expect(x('db')).toBe(0);
    expect(x('api')).toBe(column);
    expect(x('worker')).toBe(column);
    expect(x('web')).toBe(2 * column);
    expect(result.width).toBe(3 * column - DEFAULT_LAYOUT.gapX);
    expect(result.crossings).toBe(0);
  });

  it('gives members of a column distinct, non-overlapping rows', () => {
    const result = layoutLayered([['a', 'b', 'c']], []);
    const ys = ['a', 'b', 'c'].map((id) => result.positions.get(id)?.y as number);
    expect(new Set(ys).size).toBe(3);
    for (let i = 1; i < ys.length; i += 1) {
      expect((ys[i] as number) - (ys[i - 1] as number)).toBeGreaterThanOrEqual(
        DEFAULT_LAYOUT.nodeHeight + DEFAULT_LAYOUT.gapY,
      );
    }
  });

  it('reorders a column to remove the crossing of two chains', () => {
    // a1 -> b2 and a2 -> b1 cross in the given order; swapping b1/b2 removes it.
    const result = layoutLayered(
      [
        ['a1', 'a2'],
        ['b1', 'b2'],
      ],
      [
        { from: 'a1', to: 'b2' },
        { from: 'a2', to: 'b1' },
      ],
    );
    expect(result.crossings).toBe(0);
    expect(result.order[1]).toEqual(['b2', 'b1']);
  });

  it('keeps the given order of members that have no neighbours (stable)', () => {
    const result = layoutLayered([['x', 'y', 'z']], []);
    expect(result.order).toEqual([['x', 'y', 'z']]);
  });

  it('reserves a slot for an edge that skips a layer, without returning a position for it', () => {
    const result = layoutLayered(
      [['a'], ['b'], ['c']],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'a', to: 'c' },
      ],
    );
    expect([...result.positions.keys()].sort()).toEqual(['a', 'b', 'c']);
    // b and the virtual node of a->c share the middle column: b is not on the straight a-c line.
    expect(result.order[1]).toEqual(['b']);
    expect(result.positions.get('b')?.y).not.toBe(result.positions.get('a')?.y);
  });

  it('ignores edges that do not go to a later layer or name unknown members', () => {
    const result = layoutLayered(
      [['a'], ['b']],
      [
        { from: 'b', to: 'a' },
        { from: 'a', to: 'ghost' },
      ],
    );
    expect(result.crossings).toBe(0);
    expect(result.positions.size).toBe(2);
  });

  it('is deterministic', () => {
    const graph = wideGraph(10, 20);
    const edges = graph.dependencies.map((d) => ({ from: d.dependsOnMemberId, to: d.memberId }));
    const a = layoutLayered(graph.layers, edges);
    const b = layoutLayered(graph.layers, edges);
    expect([...a.positions]).toEqual([...b.positions]);
  });

  it('lays out 200 members in well under a second and does not worsen the given order', () => {
    const graph = wideGraph(10, 20);
    const edges = graph.dependencies.map((d) => ({ from: d.dependsOnMemberId, to: d.memberId }));
    const started = performance.now();
    const result = layoutLayered(graph.layers, edges);
    const elapsed = performance.now() - started;
    const unsorted = layoutLayered(graph.layers, edges, { sweeps: 0 });
    expect(result.positions.size).toBe(200);
    expect(elapsed).toBeLessThan(250);
    expect(result.crossings).toBeLessThanOrEqual(unsorted.crossings);
  });
});

describe('countCrossings', () => {
  it('counts one crossing for two swapped edges and none for parallel ones', () => {
    const order = [
      ['a1', 'a2'],
      ['b1', 'b2'],
    ];
    expect(
      countCrossings(order, [
        { from: 'a1', to: 'b2' },
        { from: 'a2', to: 'b1' },
      ]),
    ).toBe(1);
    expect(
      countCrossings(order, [
        { from: 'a1', to: 'b1' },
        { from: 'a2', to: 'b2' },
      ]),
    ).toBe(0);
  });

  it('does not count edges that share an end', () => {
    const order = [
      ['a1', 'a2'],
      ['b1', 'b2'],
    ];
    expect(
      countCrossings(order, [
        { from: 'a1', to: 'b1' },
        { from: 'a1', to: 'b2' },
        { from: 'a2', to: 'b2' },
      ]),
    ).toBe(0);
  });
});
