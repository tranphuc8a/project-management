import { describe, expect, it } from 'vitest';
import {
  buildGraphModel,
  edgeId,
  layersFor,
  longestChain,
  nextFocus,
  nodeInView,
} from '../../../src/screens/workspaces/graph/graph-model';
import { dep, member, members, wideGraph } from './fixtures';

const label = (id: string) => `label-${id}`;

describe('layersFor', () => {
  it('keeps the server layers when they cover exactly the members', () => {
    const layers = layersFor(['a', 'b'], [['a'], ['b']], [dep('b', 'a')]);
    expect(layers).toEqual([['a'], ['b']]);
  });

  it('computes layers itself when the server list is stale (a member was added)', () => {
    const layers = layersFor(['a', 'b', 'c'], [['a'], ['b']], [dep('b', 'a'), dep('c', 'b')]);
    expect(layers).toEqual([['a'], ['b'], ['c']]);
  });

  it('computes layers itself when there are none (graph not loaded yet)', () => {
    expect(layersFor(['a', 'b'], undefined, [dep('b', 'a')])).toEqual([['a'], ['b']]);
    expect(layersFor(['a', 'b'], undefined, [])).toEqual([['a', 'b']]);
  });

  it('puts a member after its deepest dependency', () => {
    const layers = layersFor(['a', 'b', 'c'], undefined, [
      dep('c', 'a'),
      dep('c', 'b'),
      dep('b', 'a'),
    ]);
    expect(layers).toEqual([['a'], ['b'], ['c']]);
  });

  it('never loses a member that sits in a cycle', () => {
    const layers = layersFor(['a', 'b'], undefined, [dep('a', 'b'), dep('b', 'a')]);
    expect(layers.flat().sort()).toEqual(['a', 'b']);
  });
});

describe('longestChain', () => {
  it('follows the longest dependency chain, ties to the earlier member', () => {
    const chain = longestChain(
      [['db', 'cache'], ['api'], ['web']],
      [dep('api', 'db'), dep('api', 'cache'), dep('web', 'api')],
    );
    expect(chain).toEqual(['db', 'api', 'web']);
  });
});

describe('buildGraphModel', () => {
  const base = {
    members: members('db', 'api', 'web'),
    dependencies: [dep('api', 'db'), dep('web', 'api', 'on_success')],
    graph: { layers: [['db'], ['api'], ['web']], criticalPath: ['db', 'api', 'web'] },
    labelOf: label,
  };

  it('draws a member per node and an edge per dependency, dependency on the left', () => {
    const model = buildGraphModel(base);
    expect(model.nodes.map((n) => n.id)).toEqual(['db', 'api', 'web']);
    expect(model.nodes.map((n) => n.label)).toEqual(['label-db', 'label-api', 'label-web']);
    expect(model.edges).toEqual([
      {
        id: edgeId('db', 'api'),
        source: 'db',
        target: 'api',
        condition: 'on_ready',
        critical: true,
      },
      {
        id: edgeId('api', 'web'),
        source: 'api',
        target: 'web',
        condition: 'on_success',
        critical: true,
      },
    ]);
    const x = (id: string) => model.nodes.find((n) => n.id === id)?.x as number;
    expect(x('db')).toBeLessThan(x('api'));
    expect(x('api')).toBeLessThan(x('web'));
  });

  it('marks the critical path, but not a lone member (nothing to emphasise)', () => {
    const model = buildGraphModel(base);
    expect(model.criticalPath).toEqual(['db', 'api', 'web']);
    expect(model.nodes.every((n) => n.critical)).toBe(true);
    const lone = buildGraphModel({
      members: members('a'),
      dependencies: [],
      graph: { layers: [['a']], criticalPath: ['a'] },
      labelOf: label,
    });
    expect(lone.criticalPath).toEqual([]);
    expect(lone.nodes[0]?.critical).toBe(false);
  });

  it('computes the critical path itself when the server sent none', () => {
    const model = buildGraphModel({ ...base, graph: undefined });
    expect(model.criticalPath).toEqual(['db', 'api', 'web']);
  });

  it('drops edges that name members that are not in the graph', () => {
    const model = buildGraphModel({
      ...base,
      dependencies: [...base.dependencies, dep('web', 'ghost'), dep('web', 'web')],
    });
    expect(model.edges).toHaveLength(2);
  });

  it('lets a saved position win over the computed one', () => {
    const model = buildGraphModel({
      ...base,
      members: [
        member('db', { position: { x: 500, y: 40 } }),
        member('api', { sortOrder: 1 }),
        member('web', { sortOrder: 2 }),
      ],
    });
    expect(model.nodes.find((n) => n.id === 'db')).toMatchObject({ x: 500, y: 40 });
  });

  it('orders the neighbours of a node top to bottom as drawn', () => {
    const model = buildGraphModel({
      members: members('db', 'a', 'b'),
      dependencies: [dep('a', 'db'), dep('b', 'db')],
      graph: undefined,
      labelOf: label,
    });
    const rows = model.order[1];
    expect(model.dependents.get('db')).toEqual(rows);
  });

  it('builds a 200 member graph quickly', () => {
    const graph = wideGraph(10, 20);
    const started = performance.now();
    const model = buildGraphModel({
      members: graph.members,
      dependencies: graph.dependencies,
      graph: { layers: graph.layers, criticalPath: [] },
      labelOf: label,
    });
    expect(performance.now() - started).toBeLessThan(250);
    expect(model.nodes).toHaveLength(200);
    expect(model.edges).toHaveLength(380);
    expect(model.criticalPath.length).toBe(20);
  });
});

describe('nextFocus (keyboard navigation by topology)', () => {
  const model = buildGraphModel({
    members: members('db', 'cache', 'api', 'worker', 'web'),
    dependencies: [
      dep('api', 'db'),
      dep('api', 'cache'),
      dep('worker', 'db'),
      dep('web', 'api'),
      dep('web', 'worker'),
    ],
    graph: undefined,
    labelOf: label,
  });

  it('starts at the first member when nothing is focused', () => {
    expect(nextFocus(model, null, 'ArrowRight')).toBe(model.startOrder[0]);
    expect(nextFocus(model, 'unknown', 'ArrowDown')).toBe(model.startOrder[0]);
  });

  it('goes left to a dependency and right to a dependent', () => {
    expect(['api', 'worker']).toContain(nextFocus(model, 'db', 'ArrowRight'));
    expect(['db', 'cache']).toContain(nextFocus(model, 'api', 'ArrowLeft'));
    expect(nextFocus(model, 'db', 'ArrowLeft')).toBe('db');
    expect(nextFocus(model, 'web', 'ArrowRight')).toBe('web');
  });

  it('goes up and down inside a layer and stops at the ends', () => {
    const column = model.order[0] as string[];
    expect(nextFocus(model, column[0] as string, 'ArrowUp')).toBe(column[0]);
    expect(nextFocus(model, column[0] as string, 'ArrowDown')).toBe(column[1]);
    expect(nextFocus(model, column[column.length - 1] as string, 'ArrowDown')).toBe(
      column[column.length - 1],
    );
  });

  it('jumps to the first and last member in start order', () => {
    expect(nextFocus(model, 'api', 'Home')).toBe(model.startOrder[0]);
    expect(nextFocus(model, 'api', 'End')).toBe(model.startOrder[model.startOrder.length - 1]);
  });

  it('can reach every member from the first by following the arrow keys', () => {
    const seen = new Set<string>();
    const queue = [model.startOrder[0] as string];
    while (queue.length > 0) {
      const id = queue.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const) {
        queue.push(nextFocus(model, id, key) as string);
      }
    }
    expect(seen.size).toBe(5);
  });
});

describe('nodeInView', () => {
  const view = { x: 0, y: 0, zoom: 1 };
  const size = { width: 800, height: 400 };
  it('is true for a node well inside and false for one cut by an edge', () => {
    expect(nodeInView(view, size, { x: 100, y: 100, width: 200, height: 72 })).toBe(true);
    expect(nodeInView(view, size, { x: 700, y: 100, width: 200, height: 72 })).toBe(false);
    expect(
      nodeInView({ x: -500, y: 0, zoom: 1 }, size, { x: 100, y: 100, width: 200, height: 72 }),
    ).toBe(false);
  });
  it('accounts for the zoom', () => {
    expect(
      nodeInView({ x: 0, y: 0, zoom: 0.5 }, size, { x: 700, y: 100, width: 200, height: 72 }),
    ).toBe(true);
  });
});
