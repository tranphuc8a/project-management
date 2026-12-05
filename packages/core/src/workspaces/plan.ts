import { analyzeWorkspaceGraph, criticalPath, strongSubgraph, type GraphNodeInfo } from './dag';
import {
  dependenciesOf,
  dependentsOf,
  stopLayers,
  topologicalLayers,
  type WorkspaceDependencyEdge,
  type WorkspaceGraph,
} from './dependency-graph';

/**
 * Dry-run of a workspace run (`docs/design/15-workspace-dag.md`, 2.5.6): what a start or stop
 * would do, in which order and rounds, what it leaves out and how long it may take. Pure: the
 * caller reads the graph, the settings and the durations of past executions and nothing here
 * starts, writes or looks at the clock.
 */

/** How many past executions of an action count toward its estimate. */
export const PLAN_HISTORY_LIMIT = 20;

export interface PlanNodeInfo extends GraphNodeInfo {
  actionId: string | null;
}

export interface PlanGraph {
  /** Members in display order (it breaks ties inside a layer). */
  readonly members: readonly PlanNodeInfo[];
  readonly dependencies: readonly WorkspaceDependencyEdge[];
}

export interface PlanSettings {
  /** Nodes in their startup phase at once; null = unlimited. */
  readonly maxConcurrency: number | null;
  readonly failurePolicy: 'continue' | 'fail_fast';
}

export interface PlanScope {
  readonly memberIds: readonly string[];
  readonly withDependencies?: boolean | undefined;
  readonly withDependents?: boolean | undefined;
}

/** actionId -> `durationMs` of its succeeded executions, newest first (only the first 20 count). */
export type PlanHistory = ReadonlyMap<string, readonly number[]>;

export type PlanSkipReason = 'disabled' | 'no_action' | 'on_failure_only' | 'out_of_scope';

export interface PlanStep {
  memberId: string;
  layer: number;
  waveEstimate: number;
  estimatedMs: number | null;
  maxAttempts: number;
}

export interface PlanWarning {
  code:
    | 'edge_waits_for_exit'
    | 'retry_multiplies_action_attempts'
    | 'no_action'
    | 'out_of_scope_dependency'
    | 'nothing_to_run';
  memberId?: string;
  dependsOnMemberId?: string;
  params?: Record<string, string | number>;
}

export interface Plan {
  operation: 'start' | 'stop';
  steps: PlanStep[];
  waves: string[][];
  skipped: { memberId: string; reason: PlanSkipReason }[];
  warnings: PlanWarning[];
  criticalPath: string[];
  estimatedMs: number | null;
  unknownEstimates: number;
}

/** Median of the newest `PLAN_HISTORY_LIMIT` durations; null when there is none (no invented number). */
export function medianDuration(durations: readonly number[] | undefined): number | null {
  const sample = (durations ?? [])
    .slice(0, PLAN_HISTORY_LIMIT)
    .filter((value) => Number.isFinite(value) && value >= 0);
  if (sample.length === 0) return null;
  const sorted = [...sample].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 1
      ? (sorted[middle] as number)
      : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
  return Math.round(value);
}

/** The ids a run limited to `scope` touches (the same closure the service applies). */
function scopeIds(graph: WorkspaceGraph, scope: PlanScope | null): Set<string> | null {
  if (!scope) return null;
  const ids = new Set(scope.memberIds);
  for (const id of scope.memberIds) {
    if (scope.withDependencies) {
      for (const other of dependenciesOf(graph, id, { transitive: true })) ids.add(other);
    }
    if (scope.withDependents) {
      for (const other of dependentsOf(graph, id, { transitive: true })) ids.add(other);
    }
  }
  return ids;
}

/**
 * Assigns each node (in start order) the first round after its dependencies' rounds in which a
 * slot is free: every round starts at most `maxConcurrency` nodes. It is an estimate of the order
 * the scheduler follows, not a promise: real timing depends on readiness and on failures.
 */
function assignWaves(
  order: readonly string[],
  dependencies: ReadonlyMap<string, readonly string[]>,
  maxConcurrency: number | null,
): Map<string, number> {
  const wave = new Map<string, number>();
  const used: number[] = [];
  for (const id of order) {
    let round = 0;
    for (const dependency of dependencies.get(id) ?? []) {
      const known = wave.get(dependency);
      if (known !== undefined) round = Math.max(round, known + 1);
    }
    while (maxConcurrency !== null && (used[round] ?? 0) >= maxConcurrency) round += 1;
    wave.set(id, round);
    used[round] = (used[round] ?? 0) + 1;
  }
  return wave;
}

/**
 * What `operation` would do to the graph, assuming every node does well:
 *  - start: nodes in scope that are enabled and have an action, in start order; an `on_failure`
 *    handler whose source runs is left out (it only runs after a failure);
 *  - stop: every node in scope, dependents first (strong edges only, like the real stop).
 * A cyclic graph throws like `topologicalLayers`; the service only plans stored (acyclic) graphs.
 */
export function plan(
  graph: PlanGraph,
  settings: PlanSettings,
  scope: PlanScope | null,
  history: PlanHistory,
  operation: 'start' | 'stop' = 'start',
): Plan {
  const plain: WorkspaceGraph = {
    members: graph.members.map((member) => member.id),
    dependencies: graph.dependencies,
  };
  const info = new Map(graph.members.map((member) => [member.id, member]));
  const closure = operation === 'stop' ? strongSubgraph(plain) : plain;
  const inScope = scopeIds(closure, scope);
  const layerOf = new Map<string, number>();
  topologicalLayers(plain).forEach((layer, index) => {
    for (const id of layer) layerOf.set(id, index);
  });
  const order =
    operation === 'stop'
      ? stopLayers(strongSubgraph(plain)).flat()
      : topologicalLayers(plain).flat();

  const skipped: Plan['skipped'] = [];
  const running = new Set<string>();
  const incoming = new Map<string, WorkspaceDependencyEdge[]>();
  for (const edge of plain.dependencies) {
    const list = incoming.get(edge.memberId) ?? [];
    list.push(edge);
    incoming.set(edge.memberId, list);
  }
  for (const id of order) {
    const node = info.get(id);
    if (!node) continue;
    if (inScope && !inScope.has(id)) {
      skipped.push({ memberId: id, reason: 'out_of_scope' });
      continue;
    }
    if (operation === 'stop') {
      running.add(id);
      continue;
    }
    if (node.enabled === false) skipped.push({ memberId: id, reason: 'disabled' });
    else if (!node.hasAction) skipped.push({ memberId: id, reason: 'no_action' });
    else if (
      (incoming.get(id) ?? []).some(
        (edge) => edge.condition === 'on_failure' && running.has(edge.dependsOnMemberId),
      )
    ) {
      skipped.push({ memberId: id, reason: 'on_failure_only' });
    } else running.add(id);
  }

  // Display order for the skipped list: the order of the graph, not of the layers.
  const position = new Map(plain.members.map((id, index) => [id, index]));
  skipped.sort(
    (left, right) => (position.get(left.memberId) ?? 0) - (position.get(right.memberId) ?? 0),
  );

  const steps = order.filter((id) => running.has(id));
  const stepEdges = plain.dependencies.filter(
    (edge) => running.has(edge.memberId) && running.has(edge.dependsOnMemberId),
  );
  // Waves follow the direction of the run: dependencies first when starting, dependents first
  // when stopping (a node waits for the nodes it must outlive).
  const before = new Map<string, string[]>();
  const strongEdges = operation === 'stop' ? strongSubgraph(plain).dependencies : stepEdges;
  for (const edge of strongEdges) {
    if (!running.has(edge.memberId) || !running.has(edge.dependsOnMemberId)) continue;
    const [later, earlier] =
      operation === 'stop'
        ? [edge.dependsOnMemberId, edge.memberId]
        : [edge.memberId, edge.dependsOnMemberId];
    const list = before.get(later) ?? [];
    list.push(earlier);
    before.set(later, list);
  }
  const waveOf = assignWaves(steps, before, operation === 'stop' ? null : settings.maxConcurrency);
  const waves: string[][] = [];
  for (const id of steps) (waves[waveOf.get(id) ?? 0] ??= []).push(id);

  const planSteps: PlanStep[] = steps.map((id) => {
    const node = info.get(id) as PlanNodeInfo;
    const estimate =
      operation === 'start' && node.actionId !== null
        ? medianDuration(history.get(node.actionId))
        : null;
    return {
      memberId: id,
      layer: layerOf.get(id) ?? 0,
      waveEstimate: waveOf.get(id) ?? 0,
      estimatedMs: estimate,
      maxAttempts: Math.max(1, node.retryMaxAttempts ?? 1),
    };
  });

  const unknownEstimates = planSteps.filter((step) => step.estimatedMs === null).length;
  const allKnown = planSteps.length > 0 && unknownEstimates === 0;
  const warnings: PlanWarning[] = [];
  const stepSet = new Set(steps);
  if (operation === 'start') {
    const analysis = analyzeWorkspaceGraph({
      members: graph.members,
      dependencies: graph.dependencies,
    });
    for (const warning of analysis.warnings) {
      if (warning.memberId !== undefined && !stepSet.has(warning.memberId)) continue;
      warnings.push(warning);
    }
    if (inScope) {
      for (const edge of plain.dependencies) {
        if (stepSet.has(edge.memberId) && !inScope.has(edge.dependsOnMemberId)) {
          warnings.push({
            code: 'out_of_scope_dependency',
            memberId: edge.memberId,
            dependsOnMemberId: edge.dependsOnMemberId,
          });
        }
      }
    }
  }
  if (steps.length === 0) warnings.push({ code: 'nothing_to_run' });

  const path = (() => {
    if (steps.length === 0) return [];
    const subgraph: WorkspaceGraph = { members: steps, dependencies: stepEdges };
    const weights = allKnown
      ? new Map(planSteps.map((step) => [step.memberId, Math.max(1, step.estimatedMs ?? 0)]))
      : undefined;
    return criticalPath(subgraph, weights);
  })();
  const total = allKnown
    ? path.reduce(
        (sum, id) => sum + (planSteps.find((step) => step.memberId === id)?.estimatedMs ?? 0),
        0,
      )
    : null;

  return {
    operation,
    steps: planSteps,
    waves,
    skipped,
    warnings,
    criticalPath: operation === 'start' ? path : [],
    estimatedMs: operation === 'start' ? total : null,
    unknownEstimates: operation === 'start' ? unknownEstimates : 0,
  };
}
