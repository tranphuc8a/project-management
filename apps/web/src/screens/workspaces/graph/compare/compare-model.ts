import type { WorkspaceMemberStateDto, WorkspaceRunDto } from '@dwp/contracts';
import { buildGantt, type GanttEdge } from '../timeline/gantt-model';

// Pure model of "So sánh hai lần chạy" (docs/design/15-workspace-dag.md §6 mục 7): per node, what
// changed between run A (the baseline) and run B: state, duration, attempts, node added/gone.

export type CompareSide = {
  state: WorkspaceMemberStateDto;
  /** Own duration; null when the node never started or has not ended. */
  durationMs: number | null;
  attempt: number;
  maxAttempts: number;
  tolerated: boolean;
};

export type DurationTrend = 'slower' | 'faster' | 'same' | 'unknown';

export type CompareKind =
  /** In both runs. */
  | 'both'
  /** Only in B: a node that is new. */
  | 'added'
  /** Only in A: a node that is gone. */
  | 'removed';

export type CompareRow = {
  memberId: string;
  label: string;
  kind: CompareKind;
  a: CompareSide | null;
  b: CompareSide | null;
  stateChanged: boolean;
  /** B minus A (ms), only when both sides have a duration. */
  deltaMs: number | null;
  /** `deltaMs` relative to A, null when A is 0 or unknown. */
  deltaPct: number | null;
  trend: DurationTrend;
  attemptDelta: number;
  /** Anything differs (state, new/gone, a duration beyond the threshold, attempts). */
  differs: boolean;
  critical: { a: boolean; b: boolean };
};

export type CompareSummary = {
  total: number;
  added: number;
  removed: number;
  stateChanged: number;
  slower: number;
  faster: number;
  unchanged: number;
  /** Wall-clock length of each run; null while it has not ended. */
  wallA: number | null;
  wallB: number | null;
  wallDeltaMs: number | null;
  /** Length of the real critical path of each run (null when it has none). */
  criticalA: number | null;
  criticalB: number | null;
  statusA: WorkspaceRunDto['status'];
  statusB: WorkspaceRunDto['status'];
};

export type RunComparison = { rows: CompareRow[]; summary: CompareSummary };

export type Threshold = {
  /** A duration change smaller than this many ms is "same". */
  minMs: number;
  /** ... and smaller than this fraction of A. */
  minRatio: number;
};

export const DEFAULT_THRESHOLD: Threshold = { minMs: 500, minRatio: 0.1 };

export function trendOf(
  a: number | null,
  b: number | null,
  threshold: Threshold = DEFAULT_THRESHOLD,
): DurationTrend {
  if (a === null || b === null) return 'unknown';
  const delta = b - a;
  const limit = Math.max(threshold.minMs, Math.abs(a) * threshold.minRatio);
  if (Math.abs(delta) < limit) return 'same';
  return delta > 0 ? 'slower' : 'faster';
}

const side = (member: WorkspaceRunDto['members'][number]): CompareSide => ({
  state: member.state,
  durationMs:
    member.startedAt !== null && member.endedAt !== null
      ? Math.max(0, member.endedAt - member.startedAt)
      : null,
  attempt: member.attempt,
  maxAttempts: member.maxAttempts,
  tolerated: member.tolerated,
});

const wallOf = (run: WorkspaceRunDto): number | null =>
  run.finishedAt === null ? null : Math.max(0, run.finishedAt - run.startedAt);

export function diffRuns(input: {
  a: WorkspaceRunDto;
  b: WorkspaceRunDto;
  /** Label of a node by id; `fallback` is the project/action name stored in the run. */
  labelOf: (memberId: string, fallback: string) => string;
  dependencies: readonly GanttEdge[];
  threshold?: Threshold;
}): RunComparison {
  const { a, b } = input;
  const threshold = input.threshold ?? DEFAULT_THRESHOLD;
  const membersA = new Map(a.members.map((member) => [member.memberId, member]));
  const membersB = new Map(b.members.map((member) => [member.memberId, member]));
  const ids = [...new Set([...membersA.keys(), ...membersB.keys()])];

  // The critical path of a finished run is fixed; an active run is measured up to its last event.
  const criticalOf = (run: WorkspaceRunDto) => {
    const now = Math.max(
      run.startedAt,
      run.finishedAt ?? 0,
      ...run.members.map((member) => member.endedAt ?? member.startedAt ?? 0),
    );
    return buildGantt({
      run,
      dependencies: input.dependencies,
      labelOf: (member) => member.memberId,
      now,
    }).critical;
  };
  const criticalA = criticalOf(a);
  const criticalB = criticalOf(b);
  const onA = new Set(criticalA?.path ?? []);
  const onB = new Set(criticalB?.path ?? []);

  const rows: CompareRow[] = ids.map((memberId) => {
    const ma = membersA.get(memberId);
    const mb = membersB.get(memberId);
    const sa = ma ? side(ma) : null;
    const sb = mb ? side(mb) : null;
    const kind: CompareKind = sa && sb ? 'both' : sb ? 'added' : 'removed';
    const stateChanged = kind === 'both' && (sa as CompareSide).state !== (sb as CompareSide).state;
    const trend = kind === 'both' ? trendOf(sa!.durationMs, sb!.durationMs, threshold) : 'unknown';
    const deltaMs =
      kind === 'both' && sa!.durationMs !== null && sb!.durationMs !== null
        ? sb!.durationMs - sa!.durationMs
        : null;
    const deltaPct =
      deltaMs !== null && (sa!.durationMs as number) > 0
        ? deltaMs / (sa!.durationMs as number)
        : null;
    const attemptDelta = kind === 'both' ? sb!.attempt - sa!.attempt : 0;
    const member = (mb ?? ma)!;
    return {
      memberId,
      label: input.labelOf(
        memberId,
        member.actionName ? `${member.projectName} · ${member.actionName}` : member.projectName,
      ),
      kind,
      a: sa,
      b: sb,
      stateChanged,
      deltaMs,
      deltaPct,
      trend,
      attemptDelta,
      differs:
        kind !== 'both' ||
        stateChanged ||
        trend === 'slower' ||
        trend === 'faster' ||
        attemptDelta !== 0,
      critical: { a: onA.has(memberId), b: onB.has(memberId) },
    };
  });

  // Worst news first: gone/new nodes, state changes, then the biggest slowdowns and speedups.
  const rank = (row: CompareRow): number =>
    row.kind !== 'both'
      ? 0
      : row.stateChanged
        ? 1
        : row.trend === 'slower'
          ? 2
          : row.trend === 'faster'
            ? 3
            : row.attemptDelta !== 0
              ? 4
              : 5;
  rows.sort(
    (x, y) =>
      rank(x) - rank(y) ||
      Math.abs(y.deltaMs ?? 0) - Math.abs(x.deltaMs ?? 0) ||
      x.label.localeCompare(y.label) ||
      x.memberId.localeCompare(y.memberId),
  );

  const wallA = wallOf(a);
  const wallB = wallOf(b);
  const summary: CompareSummary = {
    total: rows.length,
    added: rows.filter((row) => row.kind === 'added').length,
    removed: rows.filter((row) => row.kind === 'removed').length,
    stateChanged: rows.filter((row) => row.stateChanged).length,
    slower: rows.filter((row) => row.trend === 'slower').length,
    faster: rows.filter((row) => row.trend === 'faster').length,
    unchanged: rows.filter((row) => !row.differs).length,
    wallA,
    wallB,
    wallDeltaMs: wallA !== null && wallB !== null ? wallB - wallA : null,
    criticalA: criticalA?.spanMs ?? null,
    criticalB: criticalB?.spanMs ?? null,
    statusA: a.status,
    statusB: b.status,
  };
  return { rows, summary };
}
