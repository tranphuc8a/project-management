import type { DagEdgeCondition } from './dependency-graph';

/**
 * Pure decisions of the workspace run scheduler (`docs/design/15-workspace-dag.md`, 2.2 and 2.5):
 * whether an edge is satisfied, what an incoming set of edges means for a node, and the retry
 * policy arithmetic. Nothing here touches time, I/O or the run itself, so it is tested with plain
 * values; the module layer feeds it the live state of the sources.
 */

/** The facts about an edge's source that its condition depends on. */
export interface EdgeSource {
  /** Member state in the run (or the one derived from the live execution for out-of-scope sources). */
  readonly state: string;
  /** The source reached its readiness at some point (service settled, one-shot finished). */
  readonly ready: boolean;
  /** `failed`, but `onError: 'continue'` tolerates it. */
  readonly tolerated: boolean;
}

/**
 *  - satisfied: the dependent may go on as far as this edge is concerned;
 *  - waiting: the source has not got there yet;
 *  - blocked: it never will and the dependent must not start (strong edge, source failed/stopped);
 *  - not_met: it never will and that is fine: the dependent is skipped (`on_failure` handler).
 */
export type EdgeVerdict = 'satisfied' | 'waiting' | 'blocked' | 'not_met';

const TERMINAL = new Set(['succeeded', 'failed', 'blocked', 'skipped', 'stopped']);

/** A state that cannot change by itself any more (a late `failed` of a ready service aside). */
export function isFinalNodeState(state: string): boolean {
  return TERMINAL.has(state);
}

/**
 * Verdict of one edge. A skipped source never holds anything back (it was disabled, had nothing
 * to start, or was skipped by hand: the dependent behaves as if it were not there); a failure
 * that `onError: 'continue'` tolerates counts as a success for `on_ready`/`on_success`.
 */
export function edgeVerdict(
  condition: DagEdgeCondition | undefined,
  source: EdgeSource,
): EdgeVerdict {
  const { state } = source;
  switch (condition ?? 'on_ready') {
    case 'on_ready':
      if (source.ready || state === 'succeeded' || state === 'skipped') return 'satisfied';
      if (state === 'failed') return source.tolerated ? 'satisfied' : 'blocked';
      return state === 'blocked' || state === 'stopped' ? 'blocked' : 'waiting';
    case 'on_success':
      if (state === 'succeeded' || state === 'skipped') return 'satisfied';
      if (state === 'failed') return source.tolerated ? 'satisfied' : 'blocked';
      return state === 'blocked' || state === 'stopped' ? 'blocked' : 'waiting';
    case 'on_complete':
      return isFinalNodeState(state) ? 'satisfied' : 'waiting';
    case 'on_failure':
      if (state === 'failed') return 'satisfied';
      return isFinalNodeState(state) ? 'not_met' : 'waiting';
  }
}

export interface IncomingEdge {
  /** The member the edge comes from. */
  readonly sourceId: string;
  readonly condition?: DagEdgeCondition;
  readonly source: EdgeSource;
}

export type NodeDecision =
  | { readonly kind: 'ready' }
  | { readonly kind: 'wait' }
  /** `blockedBy`: the root members at fault (failed/stopped), in the order of the edges. */
  | { readonly kind: 'blocked'; readonly blockedBy: string[] }
  | { readonly kind: 'skip' };

/**
 * What the incoming edges of a node add up to (they combine with AND):
 * any blocked edge blocks the node; else any unmet handler condition skips it; else it waits while
 * any edge is waiting; else it is ready. `rootsOf` gives the root cause of a blocked source: the
 * members it was itself blocked by, so blocking is transitive and names the failed member.
 */
export function decideNode(
  edges: readonly IncomingEdge[],
  rootsOf: (sourceId: string) => readonly string[],
): NodeDecision {
  const blockers: string[] = [];
  let notMet = false;
  let waiting = false;
  for (const edge of edges) {
    switch (edgeVerdict(edge.condition, edge.source)) {
      case 'blocked': {
        const roots = edge.source.state === 'blocked' ? rootsOf(edge.sourceId) : [edge.sourceId];
        for (const root of roots) if (!blockers.includes(root)) blockers.push(root);
        break;
      }
      case 'not_met':
        notMet = true;
        break;
      case 'waiting':
        waiting = true;
        break;
      case 'satisfied':
        break;
    }
  }
  if (blockers.length > 0) return { kind: 'blocked', blockedBy: blockers };
  if (notMet) return { kind: 'skip' };
  return waiting ? { kind: 'wait' } : { kind: 'ready' };
}

// --- retry ---------------------------------------------------------------------------------------

export interface RetryPolicyLike {
  readonly maxAttempts: number;
  readonly backoff?:
    | {
        readonly kind: 'fixed' | 'exponential';
        readonly delayMs: number;
        readonly factor?: number | undefined;
        readonly maxDelayMs?: number | undefined;
        readonly jitter?: number | undefined;
      }
    | undefined;
  readonly retryOn?: readonly ('failed' | 'timed_out')[] | undefined;
}

export type AttemptOutcome = 'failed' | 'timed_out' | 'cancelled';

/** Total attempts a node may make (the first included); no policy means one. */
export function maxAttemptsOf(policy: RetryPolicyLike | null | undefined): number {
  return policy?.maxAttempts ?? 1;
}

/** Whether `attempt` (1-based, just ended with `outcome`) is followed by another one. */
export function shouldRetry(
  policy: RetryPolicyLike | null | undefined,
  attempt: number,
  outcome: AttemptOutcome,
  maxAttempts: number = maxAttemptsOf(policy),
): boolean {
  if (outcome === 'cancelled' || !policy) return false;
  if (attempt >= maxAttempts) return false;
  return (policy.retryOn ?? ['failed', 'timed_out']).includes(outcome);
}

/**
 * Wait before attempt `next` (>= 2): `min(maxDelayMs, delayMs * factor^(next-2)) * (1 +- jitter)`.
 * `random` returns [0, 1) and is injected so tests and the engine control it. Never negative.
 */
export function retryDelayMs(
  policy: RetryPolicyLike | null | undefined,
  next: number,
  random: () => number = Math.random,
): number {
  const backoff = policy?.backoff;
  if (!backoff) return 0;
  const grown =
    backoff.kind === 'fixed'
      ? backoff.delayMs
      : backoff.delayMs * Math.pow(backoff.factor ?? 2, Math.max(0, next - 2));
  const capped = backoff.maxDelayMs === undefined ? grown : Math.min(backoff.maxDelayMs, grown);
  const spread = backoff.jitter ? 1 + backoff.jitter * (random() * 2 - 1) : 1;
  return Math.max(0, Math.round(capped * spread));
}

// --- summary -------------------------------------------------------------------------------------

export interface RunSummary {
  total: number;
  /** pending, queued, retrying. */
  waiting: number;
  /** starting, running, stopping. */
  active: number;
  succeeded: number;
  failed: number;
  /** Failed members whose failure was tolerated; also counted in `failed`. */
  tolerated: number;
  blocked: number;
  skipped: number;
  stopped: number;
}

/** Counts of members by group (the same shape as `WorkspaceRunSummaryDto`). */
export function summarizeStates(
  members: readonly { readonly state: string; readonly tolerated?: boolean }[],
): RunSummary {
  const summary: RunSummary = {
    total: members.length,
    waiting: 0,
    active: 0,
    succeeded: 0,
    failed: 0,
    tolerated: 0,
    blocked: 0,
    skipped: 0,
    stopped: 0,
  };
  for (const member of members) {
    switch (member.state) {
      case 'pending':
      case 'queued':
      case 'retrying':
        summary.waiting += 1;
        break;
      case 'starting':
      case 'running':
      case 'stopping':
        summary.active += 1;
        break;
      case 'succeeded':
        summary.succeeded += 1;
        break;
      case 'failed':
        summary.failed += 1;
        if (member.tolerated) summary.tolerated += 1;
        break;
      case 'blocked':
        summary.blocked += 1;
        break;
      case 'skipped':
        summary.skipped += 1;
        break;
      case 'stopped':
        summary.stopped += 1;
        break;
    }
  }
  return summary;
}
