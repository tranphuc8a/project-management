import {
  DAG_EDGE_CONDITIONS,
  isStrongCondition,
  startOrder,
  topologicalLayers,
  type WorkspaceDependencyEdge,
  type WorkspaceGraph,
} from './dependency-graph';

/**
 * Pure helpers for the workspace DAG editor and engine (`docs/design/15-workspace-dag.md`, 2.2/2.4):
 * strong-edge subgraph, instant cycle check, critical path and a non-throwing analysis that lists
 * every problem at once (the server's `POST /graph/validate`).
 */

/** The graph restricted to strong edges: the ones that decide stop order. */
export function strongSubgraph(graph: WorkspaceGraph): WorkspaceGraph {
  return {
    members: graph.members,
    dependencies: graph.dependencies.filter((edge) => isStrongCondition(edge.condition)),
  };
}

/**
 * The cycle that adding "`memberId` depends on `dependsOnMemberId`" would create, as ids following
 * "depends on" with the first id repeated at the end (`[a, b, a]`), or null when the edge is safe.
 * A self edge is a cycle `[a, a]`. Unknown ids are never reported as cycles. O(V + E): this is
 * the check the canvas runs while the user drags an edge (the web app has a copy of it, tested
 * against the same vectors: `packages/core/test/workspaces/graph-vectors.json`).
 */
export function wouldCreateCycle(
  graph: Pick<WorkspaceGraph, 'dependencies'>,
  memberId: string,
  dependsOnMemberId: string,
): string[] | null {
  if (memberId === dependsOnMemberId) return [memberId, memberId];
  const dependsOn = new Map<string, string[]>();
  for (const edge of graph.dependencies) {
    const list = dependsOn.get(edge.memberId);
    if (list) list.push(edge.dependsOnMemberId);
    else dependsOn.set(edge.memberId, [edge.dependsOnMemberId]);
  }
  // A path dependsOnMemberId ~> memberId (following "depends on") closes the cycle.
  const parent = new Map<string, string>();
  const seen = new Set<string>([dependsOnMemberId]);
  const queue = [dependsOnMemberId];
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index] as string;
    if (current === memberId) {
      // Walk back to `dependsOnMemberId`, then read the path in "depends on" direction.
      const path = [memberId];
      for (let step = memberId; step !== dependsOnMemberId;) {
        step = parent.get(step) as string;
        path.push(step);
      }
      return [memberId, ...path.reverse()];
    }
    for (const next of dependsOn.get(current) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      parent.set(next, current);
      queue.push(next);
    }
  }
  return null;
}

/**
 * The heaviest chain of members from a root dependency to the last dependent (ids in start
 * order). `weights` defaults to 1 per member (then it is the longest chain); ties go to the
 * member earlier in display order. Throws for a cyclic graph like `topologicalLayers`.
 */
export function criticalPath(
  graph: WorkspaceGraph,
  weights: ReadonlyMap<string, number> = new Map(),
): string[] {
  const order = startOrder(graph);
  if (order.length === 0) return [];
  const weightOf = (id: string): number => weights.get(id) ?? 1;
  const dependencies = new Map<string, string[]>();
  for (const edge of graph.dependencies) {
    const list = dependencies.get(edge.memberId);
    if (list) list.push(edge.dependsOnMemberId);
    else dependencies.set(edge.memberId, [edge.dependsOnMemberId]);
  }
  const total = new Map<string, number>();
  const previous = new Map<string, string>();
  for (const id of order) {
    let best = 0;
    let via: string | undefined;
    for (const dependency of dependencies.get(id) ?? []) {
      const value = total.get(dependency) ?? 0;
      if (value > best) {
        best = value;
        via = dependency;
      }
    }
    total.set(id, best + weightOf(id));
    if (via !== undefined) previous.set(id, via);
  }
  let end = order[0] as string;
  for (const id of order) {
    if ((total.get(id) ?? 0) > (total.get(end) ?? 0)) end = id;
  }
  const path = [end];
  for (let step = previous.get(end); step !== undefined; step = previous.get(step)) {
    path.push(step);
  }
  return path.reverse();
}

// --- analysis (non-throwing) --------------------------------------------------------------------

export type GraphIssueCode =
  | 'duplicate_member'
  | 'unknown_member'
  | 'self_dependency'
  | 'duplicate_dependency'
  | 'invalid_condition'
  | 'cycle';

export interface GraphIssue {
  code: GraphIssueCode;
  memberId?: string;
  dependsOnMemberId?: string;
  /** For `cycle`: ids following "depends on", the first repeated at the end. */
  cycle?: string[];
}

export type GraphWarningCode =
  'edge_waits_for_exit' | 'retry_multiplies_action_attempts' | 'no_action';

export interface GraphWarning {
  code: GraphWarningCode;
  memberId?: string;
  dependsOnMemberId?: string;
  /** Values for the wording (`attempts`, `actionAttempts`, `condition`). */
  params?: Record<string, string | number>;
}

export interface GraphNodeInfo {
  id: string;
  readiness: 'running' | 'succeeded';
  /** Default true. */
  enabled?: boolean;
  hasAction: boolean;
  /** `retry.maxAttempts` of the node, if it has a retry policy. */
  retryMaxAttempts?: number | null;
  /** `maxAttempts` of the member's action (retries inside one execution). */
  actionMaxAttempts?: number | null;
}

export interface GraphAnalysis {
  valid: boolean;
  issues: GraphIssue[];
  warnings: GraphWarning[];
  /** Start layers; empty while the graph has issues. */
  layers: string[][];
}

/**
 * Lists every structural problem (not just the first) and the non-blocking warnings of 2.2/2.5.3.
 * Mirrors `validateWorkspaceGraph` for the issues, so a graph with no issues here is accepted by it.
 */
export function analyzeWorkspaceGraph(input: {
  members: readonly GraphNodeInfo[];
  dependencies: readonly WorkspaceDependencyEdge[];
}): GraphAnalysis {
  const issues: GraphIssue[] = [];
  const warnings: GraphWarning[] = [];
  const known = new Map<string, GraphNodeInfo>();
  for (const member of input.members) {
    if (known.has(member.id)) issues.push({ code: 'duplicate_member', memberId: member.id });
    else known.set(member.id, member);
  }

  const seen = new Set<string>();
  const valid: WorkspaceDependencyEdge[] = [];
  for (const edge of input.dependencies) {
    const ids = { memberId: edge.memberId, dependsOnMemberId: edge.dependsOnMemberId };
    let ok = true;
    for (const id of [edge.memberId, edge.dependsOnMemberId]) {
      if (!known.has(id)) {
        issues.push({ code: 'unknown_member', memberId: id });
        ok = false;
      }
    }
    if (edge.memberId === edge.dependsOnMemberId) {
      issues.push({ code: 'self_dependency', memberId: edge.memberId });
      ok = false;
    }
    if (edge.condition !== undefined && !DAG_EDGE_CONDITIONS.includes(edge.condition)) {
      issues.push({ code: 'invalid_condition', ...ids });
      ok = false;
    }
    const key = `${edge.memberId}\0${edge.dependsOnMemberId}`;
    if (seen.has(key)) {
      issues.push({ code: 'duplicate_dependency', ...ids });
      ok = false;
    }
    seen.add(key);
    if (ok) valid.push(edge);
  }

  const graph: WorkspaceGraph = {
    members: [...known.keys()],
    dependencies: valid,
  };
  let layers: string[][] = [];
  if (issues.length === 0) {
    try {
      layers = topologicalLayers(graph);
    } catch {
      const cycle = findCycle(graph);
      issues.push({ code: 'cycle', cycle: cycle ?? [] });
    }
  } else {
    const cycle = findCycle(graph);
    if (cycle) issues.push({ code: 'cycle', cycle });
  }

  for (const member of known.values()) {
    if (member.enabled !== false && !member.hasAction) {
      warnings.push({ code: 'no_action', memberId: member.id });
    }
    const attempts = member.retryMaxAttempts ?? 1;
    const actionAttempts = member.actionMaxAttempts ?? 1;
    if (attempts > 1 && actionAttempts > 1) {
      warnings.push({
        code: 'retry_multiplies_action_attempts',
        memberId: member.id,
        params: { attempts, actionAttempts, total: attempts * actionAttempts },
      });
    }
  }
  for (const edge of valid) {
    const source = known.get(edge.dependsOnMemberId);
    if (
      source?.readiness === 'running' &&
      (edge.condition === 'on_success' ||
        edge.condition === 'on_complete' ||
        edge.condition === 'on_failure')
    ) {
      warnings.push({
        code: 'edge_waits_for_exit',
        memberId: edge.memberId,
        dependsOnMemberId: edge.dependsOnMemberId,
        params: { condition: edge.condition },
      });
    }
  }
  return { valid: issues.length === 0, issues, warnings, layers };
}

/** First cycle of a structurally valid graph (ids following "depends on"), or null. */
function findCycle(graph: WorkspaceGraph): string[] | null {
  const dependsOn = new Map<string, string[]>();
  for (const edge of graph.dependencies) {
    const list = dependsOn.get(edge.memberId);
    if (list) list.push(edge.dependsOnMemberId);
    else dependsOn.set(edge.memberId, [edge.dependsOnMemberId]);
  }
  const state = new Map<string, 'visiting' | 'done'>();
  const path: string[] = [];
  const visit = (id: string): string[] | null => {
    state.set(id, 'visiting');
    path.push(id);
    for (const next of dependsOn.get(id) ?? []) {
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
