import type {
  DagEdgeCondition,
  WorkspaceDependencyDto,
  WorkspaceGraphDto,
  WorkspaceMemberDto,
} from '@dwp/contracts';
import { DEFAULT_LAYOUT, layoutLayered, type LayoutOptions } from './layout-layered';

// Adapter between the workspace DTOs and what the canvas draws, plus the topology the keyboard
// navigation walks (docs/design/15-workspace-dag.md §5.6). Pure and DOM-free.

export type GraphNodeModel = {
  id: string;
  label: string;
  projectId: string;
  actionId: string | null;
  enabled: boolean;
  /** Part of the longest chain of the graph (drawn emphasised). */
  critical: boolean;
  x: number;
  y: number;
  layer: number;
};

export type GraphEdgeModel = {
  /** `from` depends on nothing here: `source` is the member that is depended upon. */
  id: string;
  source: string;
  target: string;
  condition: DagEdgeCondition;
  critical: boolean;
};

export type GraphModel = {
  nodes: GraphNodeModel[];
  edges: GraphEdgeModel[];
  /** Members of each layer, top to bottom as drawn. */
  order: string[][];
  startOrder: string[];
  dependsOn: ReadonlyMap<string, readonly string[]>;
  dependents: ReadonlyMap<string, readonly string[]>;
  criticalPath: string[];
  layerOf: ReadonlyMap<string, number>;
  width: number;
  height: number;
  crossings: number;
  layoutOptions: LayoutOptions;
};

export const EDGE_CONDITIONS: readonly DagEdgeCondition[] = [
  'on_ready',
  'on_success',
  'on_complete',
  'on_failure',
];

export const edgeId = (source: string, target: string): string => `${source}→${target}`;

type DependencyInput = Pick<WorkspaceDependencyDto, 'memberId' | 'dependsOnMemberId'> & {
  condition?: DagEdgeCondition | undefined;
};

/**
 * Start layers for exactly `ids`: the server's `layers` when they cover the same members, else
 * computed here (longest chain from the roots) so a member added after the graph was read still
 * shows. Members stuck in a cycle (should not exist) go to a last layer instead of vanishing.
 */
export function layersFor(
  ids: readonly string[],
  serverLayers: readonly (readonly string[])[] | undefined,
  dependencies: readonly DependencyInput[],
): string[][] {
  const wanted = new Set(ids);
  if (serverLayers) {
    const listed = serverLayers.flat();
    if (listed.length === wanted.size && listed.every((id) => wanted.has(id))) {
      return serverLayers.filter((layer) => layer.length > 0).map((layer) => [...layer]);
    }
  }
  const dependsOn = new Map<string, string[]>();
  for (const edge of dependencies) {
    if (!wanted.has(edge.memberId) || !wanted.has(edge.dependsOnMemberId)) continue;
    const list = dependsOn.get(edge.memberId);
    if (list) list.push(edge.dependsOnMemberId);
    else dependsOn.set(edge.memberId, [edge.dependsOnMemberId]);
  }
  const depth = new Map<string, number>();
  const resolving = new Set<string>();
  const visit = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (resolving.has(id)) return -1; // cycle: ignore this edge
    resolving.add(id);
    let level = 0;
    for (const dependency of dependsOn.get(id) ?? []) {
      const below = visit(dependency);
      if (below >= 0) level = Math.max(level, below + 1);
    }
    resolving.delete(id);
    depth.set(id, level);
    return level;
  };
  const layers: string[][] = [];
  for (const id of ids) {
    const level = visit(id);
    (layers[level] ??= []).push(id);
  }
  return layers.filter((layer) => layer !== undefined && layer.length > 0);
}

/** Longest chain (in members) following "depends on" backwards from the deepest member. */
export function longestChain(
  layers: readonly (readonly string[])[],
  dependencies: readonly DependencyInput[],
): string[] {
  const dependsOn = new Map<string, string[]>();
  for (const edge of dependencies) {
    const list = dependsOn.get(edge.memberId);
    if (list) list.push(edge.dependsOnMemberId);
    else dependsOn.set(edge.memberId, [edge.dependsOnMemberId]);
  }
  const length = new Map<string, number>();
  const via = new Map<string, string>();
  let best: string | undefined;
  for (const layer of layers) {
    for (const id of layer) {
      let top = 0;
      for (const dependency of dependsOn.get(id) ?? []) {
        const value = length.get(dependency);
        if (value !== undefined && value > top) {
          top = value;
          via.set(id, dependency);
        }
      }
      length.set(id, top + 1);
      if (best === undefined || (length.get(id) as number) > (length.get(best) as number)) {
        best = id;
      }
    }
  }
  const path: string[] = [];
  for (let step = best; step !== undefined; step = via.get(step)) path.push(step);
  return path.reverse();
}

export function buildGraphModel(input: {
  members: readonly Pick<
    WorkspaceMemberDto,
    'id' | 'projectId' | 'actionId' | 'enabled' | 'position' | 'sortOrder'
  >[];
  dependencies: readonly DependencyInput[];
  graph: Pick<WorkspaceGraphDto, 'layers' | 'criticalPath'> | undefined;
  labelOf: (memberId: string) => string;
  layout?: Partial<LayoutOptions>;
}): GraphModel {
  const ids = [...input.members]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((member) => member.id);
  const known = new Set(ids);
  const dependencies = input.dependencies.filter(
    (edge) =>
      known.has(edge.memberId) &&
      known.has(edge.dependsOnMemberId) &&
      edge.memberId !== edge.dependsOnMemberId,
  );
  const layers = layersFor(ids, input.graph?.layers, dependencies);
  const layerOf = new Map<string, number>();
  layers.forEach((layer, index) => layer.forEach((id) => layerOf.set(id, index)));

  const layout = layoutLayered(
    layers,
    dependencies.map((edge) => ({ from: edge.dependsOnMemberId, to: edge.memberId })),
    input.layout,
  );

  const serverChain = (input.graph?.criticalPath ?? []).filter((id) => known.has(id));
  const chain = serverChain.length > 0 ? serverChain : longestChain(layers, dependencies);
  // One member alone is not a "path": nothing to emphasise.
  const criticalPath = chain.length >= 2 ? chain : [];
  const criticalNodes = new Set(criticalPath);
  const criticalEdges = new Set<string>();
  for (let i = 1; i < criticalPath.length; i += 1) {
    criticalEdges.add(edgeId(criticalPath[i - 1] as string, criticalPath[i] as string));
  }

  const byId = new Map(input.members.map((member) => [member.id, member]));
  const nodes: GraphNodeModel[] = ids.map((id) => {
    const member = byId.get(id) as (typeof input.members)[number];
    const placed = layout.positions.get(id) ?? { x: 0, y: 0 };
    // A position the user saved (editor, FB-D4) wins over the computed one.
    const at = member.position ?? placed;
    return {
      id,
      label: input.labelOf(id),
      projectId: member.projectId,
      actionId: member.actionId,
      enabled: member.enabled,
      critical: criticalNodes.has(id),
      x: at.x,
      y: at.y,
      layer: layerOf.get(id) ?? 0,
    };
  });

  const edges: GraphEdgeModel[] = dependencies.map((edge) => {
    const id = edgeId(edge.dependsOnMemberId, edge.memberId);
    return {
      id,
      source: edge.dependsOnMemberId,
      target: edge.memberId,
      condition: edge.condition ?? 'on_ready',
      critical: criticalEdges.has(id),
    };
  });

  const dependsOn = new Map<string, string[]>();
  const dependents = new Map<string, string[]>();
  const rowOf = new Map<string, number>();
  layout.order.forEach((column) => column.forEach((id, row) => rowOf.set(id, row)));
  for (const edge of edges) {
    const a = dependsOn.get(edge.target);
    if (a) a.push(edge.source);
    else dependsOn.set(edge.target, [edge.source]);
    const b = dependents.get(edge.source);
    if (b) b.push(edge.target);
    else dependents.set(edge.source, [edge.target]);
  }
  const byRow = (a: string, b: string) => (rowOf.get(a) ?? 0) - (rowOf.get(b) ?? 0);
  for (const list of dependsOn.values()) list.sort(byRow);
  for (const list of dependents.values()) list.sort(byRow);

  return {
    nodes,
    edges,
    order: layout.order,
    startOrder: layout.order.flat(),
    dependsOn,
    dependents,
    criticalPath,
    layerOf,
    width: layout.width,
    height: layout.height,
    crossings: layout.crossings,
    layoutOptions: { ...DEFAULT_LAYOUT, ...input.layout },
  };
}

// --- keyboard navigation by topology (not by coordinates) -----------------------------------------

export type NavKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End';

export const NAV_KEYS: readonly NavKey[] = [
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
];

export function isNavKey(key: string): key is NavKey {
  return (NAV_KEYS as readonly string[]).includes(key);
}

/**
 * The node a navigation key leads to from `current`: left = a dependency, right = a dependent
 * (the one nearest in rows to where the user came from), up/down = the neighbour in the same
 * layer, Home/End = first/last in start order. `current` null starts at the first node. A key
 * that leads nowhere returns the current node.
 */
export function nextFocus(
  model: Pick<GraphModel, 'order' | 'startOrder' | 'dependsOn' | 'dependents' | 'layerOf'>,
  current: string | null,
  key: NavKey,
): string | null {
  const first = model.startOrder[0] ?? null;
  if (current === null || !model.layerOf.has(current)) return first;
  const column = model.order[model.layerOf.get(current) as number] ?? [];
  const row = column.indexOf(current);
  const rowOf = (id: string): number => {
    const c = model.order[model.layerOf.get(id) as number] ?? [];
    return c.indexOf(id);
  };
  const nearest = (candidates: readonly string[] | undefined): string => {
    if (!candidates || candidates.length === 0) return current;
    let best = candidates[0] as string;
    for (const id of candidates) {
      if (Math.abs(rowOf(id) - row) < Math.abs(rowOf(best) - row)) best = id;
    }
    return best;
  };
  switch (key) {
    case 'ArrowLeft':
      return nearest(model.dependsOn.get(current));
    case 'ArrowRight':
      return nearest(model.dependents.get(current));
    case 'ArrowUp':
      return row > 0 ? (column[row - 1] as string) : current;
    case 'ArrowDown':
      return row >= 0 && row < column.length - 1 ? (column[row + 1] as string) : current;
    case 'Home':
      return first;
    case 'End':
      return model.startOrder[model.startOrder.length - 1] ?? null;
  }
}

/** Condition of the edge `source -> target` (a dependency edge), or null when there is none. */
export function conditionBetween(
  model: Pick<GraphModel, 'edges'>,
  dependency: string,
  dependent: string,
): DagEdgeCondition | null {
  return (
    model.edges.find((edge) => edge.source === dependency && edge.target === dependent)
      ?.condition ?? null
  );
}

// --- viewport -------------------------------------------------------------------------------------

/** Whether a node lies completely inside the visible area (with `margin` px to spare). */
export function nodeInView(
  viewport: { x: number; y: number; zoom: number },
  size: { width: number; height: number },
  node: { x: number; y: number; width: number; height: number },
  margin = 16,
): boolean {
  const left = node.x * viewport.zoom + viewport.x;
  const top = node.y * viewport.zoom + viewport.y;
  const right = left + node.width * viewport.zoom;
  const bottom = top + node.height * viewport.zoom;
  return (
    left >= margin &&
    top >= margin &&
    right <= size.width - margin &&
    bottom <= size.height - margin
  );
}
