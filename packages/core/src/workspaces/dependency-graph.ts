import {
  DependencyCycleError,
  DuplicateDependencyError,
  DuplicateMemberError,
  InvalidConditionError,
  SelfDependencyError,
  UnknownMemberError,
} from './errors';

/**
 * When an edge is satisfied (see `docs/design/15-workspace-dag.md`, 2.2):
 *  - `on_ready` (default, the behaviour before conditions existed): the dependency reached its readiness;
 *  - `on_success`: the dependency finished successfully;
 *  - `on_complete`: the dependency finished in any terminal state;
 *  - `on_failure`: the dependency finished failed or timed out.
 */
export type DagEdgeCondition = 'on_ready' | 'on_success' | 'on_complete' | 'on_failure';

export const DAG_EDGE_CONDITIONS: readonly DagEdgeCondition[] = [
  'on_ready',
  'on_success',
  'on_complete',
  'on_failure',
];

/** Strong edges decide stop order; handler edges (`on_complete`, `on_failure`) do not. */
export function isStrongCondition(condition: DagEdgeCondition | undefined): boolean {
  return condition === undefined || condition === 'on_ready' || condition === 'on_success';
}

/**
 * Dependency graph between the members of ONE workspace (pure; no I/O).
 * `memberId` depends on `dependsOnMemberId`: the dependency starts first and stops last.
 */
export interface WorkspaceDependencyEdge {
  readonly memberId: string;
  readonly dependsOnMemberId: string;
  /** Omitted means `on_ready`. */
  readonly condition?: DagEdgeCondition;
}

export interface WorkspaceGraph {
  /** Member ids in display order; the order breaks ties inside a layer. */
  readonly members: readonly string[];
  readonly dependencies: readonly WorkspaceDependencyEdge[];
}

interface Adjacency {
  /** member -> members it depends on (display order). */
  readonly dependencies: Map<string, string[]>;
  /** member -> members that depend on it (display order). */
  readonly dependents: Map<string, string[]>;
  readonly position: ReadonlyMap<string, number>;
}

function adjacency(graph: WorkspaceGraph): Adjacency {
  const position = new Map<string, number>();
  const dependencies = new Map<string, string[]>();
  const dependents = new Map<string, string[]>();
  for (const id of graph.members) {
    if (position.has(id)) throw new DuplicateMemberError(id);
    position.set(id, position.size);
    dependencies.set(id, []);
    dependents.set(id, []);
  }
  const seen = new Set<string>();
  for (const edge of graph.dependencies) {
    if (!position.has(edge.memberId)) throw new UnknownMemberError(edge.memberId);
    if (!position.has(edge.dependsOnMemberId)) throw new UnknownMemberError(edge.dependsOnMemberId);
    if (edge.memberId === edge.dependsOnMemberId) throw new SelfDependencyError(edge.memberId);
    if (edge.condition !== undefined && !DAG_EDGE_CONDITIONS.includes(edge.condition)) {
      throw new InvalidConditionError(
        edge.memberId,
        edge.dependsOnMemberId,
        String(edge.condition),
      );
    }
    const key = `${edge.memberId}\0${edge.dependsOnMemberId}`;
    if (seen.has(key)) throw new DuplicateDependencyError(edge.memberId, edge.dependsOnMemberId);
    seen.add(key);
    dependencies.get(edge.memberId)?.push(edge.dependsOnMemberId);
    dependents.get(edge.dependsOnMemberId)?.push(edge.memberId);
  }
  const byPosition = (left: string, right: string) =>
    (position.get(left) ?? 0) - (position.get(right) ?? 0);
  for (const list of [...dependencies.values(), ...dependents.values()]) list.sort(byPosition);
  return { dependencies, dependents, position };
}

/**
 * The first dependency cycle found, as ids following "depends on" with the first id repeated at
 * the end (a -> b -> a); null when the graph is acyclic. Assumes a structurally valid graph.
 */
function findCycleIn(graph: WorkspaceGraph, adj: Adjacency): string[] | null {
  const state = new Map<string, 'visiting' | 'done'>();
  const path: string[] = [];
  const visit = (id: string): string[] | null => {
    state.set(id, 'visiting');
    path.push(id);
    for (const next of adj.dependencies.get(id) ?? []) {
      const status = state.get(next);
      if (status === 'visiting') return [...path.slice(path.indexOf(next)), next];
      if (status === undefined) {
        const cycle = visit(next);
        if (cycle) return cycle;
      }
    }
    path.pop();
    state.set(id, 'done');
    return null;
  };
  for (const id of graph.members) {
    if (state.has(id)) continue;
    const cycle = visit(id);
    if (cycle) return cycle;
  }
  return null;
}

/**
 * Throws a `WorkspaceGraphError` subclass unless the graph is valid: unique members, edges only
 * between members of the workspace, no self reference, no duplicate edge, acyclic.
 */
export function validateWorkspaceGraph(graph: WorkspaceGraph): void {
  const adj = adjacency(graph);
  const cycle = findCycleIn(graph, adj);
  if (cycle) throw new DependencyCycleError(cycle);
}

/** The first dependency cycle (a -> b -> a), or null. Still throws for a structurally bad graph. */
export function findDependencyCycle(graph: WorkspaceGraph): string[] | null {
  return findCycleIn(graph, adjacency(graph));
}

/**
 * Start layers: layer 0 has no dependencies, layer n holds members whose deepest dependency chain
 * has length n. Members of one layer are independent and may start together; every dependency is
 * in an earlier layer than its dependents.
 */
export function topologicalLayers(graph: WorkspaceGraph): string[][] {
  const adj = adjacency(graph);
  const cycle = findCycleIn(graph, adj);
  if (cycle) throw new DependencyCycleError(cycle);

  const depth = new Map<string, number>();
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    const parents = adj.dependencies.get(id) ?? [];
    const value = parents.length === 0 ? 0 : Math.max(...parents.map(depthOf)) + 1;
    depth.set(id, value);
    return value;
  };
  const layers: string[][] = [];
  for (const id of graph.members) {
    const layer = depthOf(id);
    (layers[layer] ??= []).push(id);
  }
  return layers;
}

/** Flat start order: dependencies before dependents. */
export function startOrder(graph: WorkspaceGraph): string[] {
  return topologicalLayers(graph).flat();
}

/** Stop layers: dependents' layers first (the start layers reversed). */
export function stopLayers(graph: WorkspaceGraph): string[][] {
  return topologicalLayers(graph).reverse();
}

/** Flat stop order: the exact reverse of the start order, so dependents stop before dependencies. */
export function stopOrder(graph: WorkspaceGraph): string[] {
  return startOrder(graph).reverse();
}

function reach(
  graph: WorkspaceGraph,
  memberId: string,
  direction: 'dependencies' | 'dependents',
  transitive: boolean,
): string[] {
  const adj = adjacency(graph);
  if (!adj.position.has(memberId)) throw new UnknownMemberError(memberId);
  const found = new Set<string>();
  const queue = [...(adj[direction].get(memberId) ?? [])];
  while (queue.length > 0) {
    const next = queue.shift();
    if (next === undefined || found.has(next) || next === memberId) continue;
    found.add(next);
    if (transitive) queue.push(...(adj[direction].get(next) ?? []));
  }
  return [...found].sort(
    (left, right) => (adj.position.get(left) ?? 0) - (adj.position.get(right) ?? 0),
  );
}

/** Members `memberId` depends on (direct only unless `transitive`), in display order. */
export function dependenciesOf(
  graph: WorkspaceGraph,
  memberId: string,
  options: { transitive?: boolean } = {},
): string[] {
  return reach(graph, memberId, 'dependencies', options.transitive ?? false);
}

/** Members that depend on `memberId` (direct only unless `transitive`), in display order. */
export function dependentsOf(
  graph: WorkspaceGraph,
  memberId: string,
  options: { transitive?: boolean } = {},
): string[] {
  return reach(graph, memberId, 'dependents', options.transitive ?? false);
}

/**
 * Members that cannot start because something they depend on (directly or not) failed. Returns
 * blocked member -> the failed members blocking it, both in display order. A failed member is
 * never itself "blocked", and members unrelated to a failure are absent: they carry on.
 */
export function blockedBy(graph: WorkspaceGraph, failed: Iterable<string>): Map<string, string[]> {
  const adj = adjacency(graph);
  const failedSet = new Set<string>();
  for (const id of failed) {
    if (!adj.position.has(id)) throw new UnknownMemberError(id);
    failedSet.add(id);
  }
  const blockers = new Map<string, Set<string>>();
  for (const root of failedSet) {
    for (const dependent of reach(graph, root, 'dependents', true)) {
      if (failedSet.has(dependent)) continue;
      let set = blockers.get(dependent);
      if (!set) blockers.set(dependent, (set = new Set()));
      set.add(root);
    }
  }
  const order = (left: string, right: string) =>
    (adj.position.get(left) ?? 0) - (adj.position.get(right) ?? 0);
  const result = new Map<string, string[]>();
  for (const id of [...blockers.keys()].sort(order)) {
    result.set(id, [...(blockers.get(id) ?? [])].sort(order));
  }
  return result;
}
