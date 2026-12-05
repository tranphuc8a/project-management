import type {
  DagEdgeCondition,
  WorkspaceMemberStateDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
} from '@dwp/contracts';

// Pure model of the Timeline tab (docs/design/15-workspace-dag.md §5.1, §6 mục 5): turns the
// measured times of one stored run into Gantt rows, a time axis and the REAL critical path (the
// chain that actually gated the end of the run, from `startedAt`/`endedAt`, not from a guess).
// No DOM, no React: the component and the unit tests share these rules.

/** States in which a member is still using time: its bar grows with the clock. */
const OPEN_STATES: ReadonlySet<WorkspaceMemberStateDto> = new Set([
  'starting',
  'running',
  'stopping',
  'retrying',
]);

export type GanttEdge = {
  memberId: string;
  dependsOnMemberId: string;
  condition?: DagEdgeCondition | undefined;
};

export type GanttRow = {
  memberId: string;
  label: string;
  state: WorkspaceMemberStateDto;
  layer: number;
  /** Start and end, ms from the start of the run (`end` is "now" while the member is open). */
  startMs: number;
  endMs: number;
  durationMs: number;
  /** The member has not ended: its bar runs up to the current time. */
  open: boolean;
  attempt: number;
  maxAttempts: number;
  tolerated: boolean;
  overridden: boolean;
  /** On the real critical path. */
  critical: boolean;
  /** The dependency whose release let this member start (null: it started at once). */
  gatedBy: string | null;
  /** Time between that release and this member's start (scheduler wait), 0 when unknown. */
  waitMs: number;
};

/** A member of the run that has no time (never started): listed in words, not drawn. */
export type GanttIdle = {
  memberId: string;
  label: string;
  state: WorkspaceMemberStateDto;
  layer: number;
  reasonCode: string | null;
  blockedBy: readonly string[];
};

export type GanttCritical = {
  /** Member ids, first to last. */
  path: string[];
  /** From the start of the first member to the end of the last. */
  spanMs: number;
  /** Sum of the members' own durations on the path. */
  busyMs: number;
  /** Time in the path where no member ran (waiting for a slot, readiness, retries). */
  waitMs: number;
};

export type GanttModel = {
  runId: string;
  /** Absolute time (epoch ms) of the left edge of the axis. */
  originAt: number;
  /** Length of the axis in ms (never 0). */
  durationMs: number;
  rows: GanttRow[];
  idle: GanttIdle[];
  critical: GanttCritical | null;
  /** The run is still going: the axis end follows the clock. */
  live: boolean;
};

export type GanttInput = {
  run: Pick<WorkspaceRunDto, 'id' | 'startedAt' | 'finishedAt' | 'status' | 'members'>;
  dependencies: readonly GanttEdge[];
  labelOf: (member: WorkspaceRunMemberDto) => string;
  now: number;
};

const isOpen = (member: WorkspaceRunMemberDto): boolean =>
  member.endedAt === null && OPEN_STATES.has(member.state);

/**
 * The member that let `row` start: among its dependencies that ran, the one released latest.
 * An `on_ready` dependency is released when it is ready (not when it ends): its own end only counts
 * when it ended before this member started, else its start is the best lower bound we measured.
 * Other conditions need the dependency to have ended. A dependency released after this member
 * started (clock skew, an overridden node) is not the gate.
 */
function gateOf(
  row: Pick<GanttRow, 'memberId' | 'startMs'>,
  dependsOn: readonly GanttEdge[],
  rows: ReadonlyMap<string, GanttRow>,
): { memberId: string; releasedMs: number } | null {
  let best: { memberId: string; releasedMs: number } | null = null;
  for (const edge of dependsOn) {
    const dependency = rows.get(edge.dependsOnMemberId);
    if (!dependency) continue;
    const ended = !dependency.open && dependency.endMs <= row.startMs;
    let releasedMs: number;
    if ((edge.condition ?? 'on_ready') === 'on_ready') {
      releasedMs = ended ? dependency.endMs : dependency.startMs;
    } else if (ended) {
      releasedMs = dependency.endMs;
    } else {
      continue;
    }
    if (releasedMs > row.startMs) continue;
    if (best === null || releasedMs > best.releasedMs) {
      best = { memberId: dependency.memberId, releasedMs };
    }
  }
  return best;
}

/**
 * The chain of members that decided how long the run took: start from the member that ended last
 * and walk back through the dependency that gated each one. Ties go to the member that started
 * later (the more downstream one). Empty rows give `null`.
 */
export function realCriticalPath(
  rows: readonly GanttRow[],
  dependencies: readonly GanttEdge[],
): { path: string[]; gates: Map<string, { memberId: string; releasedMs: number }> } | null {
  if (rows.length === 0) return null;
  const byId = new Map(rows.map((row) => [row.memberId, row]));
  const dependsOn = new Map<string, GanttEdge[]>();
  for (const edge of dependencies) {
    const list = dependsOn.get(edge.memberId);
    if (list) list.push(edge);
    else dependsOn.set(edge.memberId, [edge]);
  }
  const gates = new Map<string, { memberId: string; releasedMs: number }>();
  for (const row of rows) {
    const gate = gateOf(row, dependsOn.get(row.memberId) ?? [], byId);
    if (gate) gates.set(row.memberId, gate);
  }
  let last = rows[0] as GanttRow;
  for (const row of rows) if (row.endMs >= last.endMs) last = row;
  const path = [last.memberId];
  const seen = new Set(path);
  for (let gate = gates.get(last.memberId); gate; gate = gates.get(gate.memberId)) {
    if (seen.has(gate.memberId)) break;
    seen.add(gate.memberId);
    path.push(gate.memberId);
  }
  return { path: path.reverse(), gates };
}

export function buildGantt(input: GanttInput): GanttModel {
  const { run, now } = input;
  const live = run.status === 'in_progress';
  const horizon = live ? Math.max(now, run.startedAt) : (run.finishedAt ?? run.startedAt);
  const started = run.members.filter((member) => member.startedAt !== null);
  const originAt = Math.min(run.startedAt, ...started.map((member) => member.startedAt as number));

  const rows: GanttRow[] = started.map((member) => {
    const open = isOpen(member);
    const startAt = member.startedAt as number;
    const endAt = open ? Math.max(horizon, startAt) : (member.endedAt ?? startAt);
    return {
      memberId: member.memberId,
      label: input.labelOf(member),
      state: member.state,
      layer: member.layer,
      startMs: startAt - originAt,
      endMs: Math.max(endAt, startAt) - originAt,
      durationMs: Math.max(endAt, startAt) - startAt,
      open,
      attempt: member.attempt,
      maxAttempts: member.maxAttempts,
      tolerated: member.tolerated,
      overridden: member.overridden,
      critical: false,
      gatedBy: null,
      waitMs: 0,
    };
  });
  rows.sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.layer - b.layer ||
      a.label.localeCompare(b.label) ||
      a.memberId.localeCompare(b.memberId),
  );

  const found = realCriticalPath(rows, input.dependencies);
  let critical: GanttCritical | null = null;
  if (found) {
    const byId = new Map(rows.map((row) => [row.memberId, row]));
    for (const [memberId, gate] of found.gates) {
      const row = byId.get(memberId);
      if (!row) continue;
      row.gatedBy = gate.memberId;
      row.waitMs = Math.max(0, row.startMs - gate.releasedMs);
    }
    const onPath = found.path.map((id) => byId.get(id)).filter((row): row is GanttRow => !!row);
    for (const row of onPath) row.critical = true;
    const first = onPath[0];
    const last = onPath[onPath.length - 1];
    if (first && last) {
      const busyMs = onPath.reduce((sum, row) => sum + row.durationMs, 0);
      const spanMs = last.endMs - first.startMs;
      critical = {
        path: found.path,
        spanMs,
        busyMs: Math.min(busyMs, spanMs),
        waitMs: Math.max(0, spanMs - busyMs),
      };
    }
  }

  const lastEnd = rows.reduce((max, row) => Math.max(max, row.endMs), 0);
  const durationMs = Math.max(1, horizon - originAt, lastEnd);

  const idle: GanttIdle[] = run.members
    .filter((member) => member.startedAt === null)
    .map((member) => ({
      memberId: member.memberId,
      label: input.labelOf(member),
      state: member.state,
      layer: member.layer,
      reasonCode: member.reasonCode ?? null,
      blockedBy: member.blockedBy,
    }))
    .sort((a, b) => a.layer - b.layer || a.label.localeCompare(b.label));

  return { runId: run.id, originAt, durationMs, rows, idle, critical, live };
}

// --- axis ---------------------------------------------------------------------------------------

const STEPS_MS = [
  1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000,
  300_000, 600_000, 1_800_000, 3_600_000, 7_200_000, 21_600_000, 43_200_000, 86_400_000,
];

/** Smallest "round" step (1-2-5 ladder, then minutes/hours) that keeps ticks `minPx` apart. */
export function tickStep(pxPerMs: number, minPx = 80): number {
  if (!(pxPerMs > 0)) return STEPS_MS[STEPS_MS.length - 1] as number;
  return (
    STEPS_MS.find((step) => step * pxPerMs >= minPx) ?? (STEPS_MS[STEPS_MS.length - 1] as number)
  );
}

/** Tick positions (ms) from 0 up to `durationMs` for a step. */
export function tickMarks(durationMs: number, step: number): number[] {
  const marks: number[] = [];
  for (let at = 0; at <= durationMs && marks.length < 2000; at += step) marks.push(at);
  return marks;
}

/** Compact axis label: 800ms, 1.5s, 2m05s, 1h03m. Locale-neutral (units are symbols). */
export function formatOffset(ms: number): string {
  const value = Math.max(0, Math.round(ms));
  if (value < 1000) return `${value}ms`;
  if (value < 10_000) return `${trimZero((value / 1000).toFixed(1))}s`;
  const seconds = Math.round(value / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${String(seconds % 60).padStart(2, '0')}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h${String(minutes % 60).padStart(2, '0')}m`;
}

function trimZero(text: string): string {
  return text.endsWith('.0') ? text.slice(0, -2) : text;
}

// --- zoom ---------------------------------------------------------------------------------------

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 64;
export const ZOOM_STEP = 1.5;

export const clampZoom = (zoom: number): number =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(zoom) ? zoom : MIN_ZOOM));

/** Pixels per ms: `fit` stretches the whole run to the track width, `zoom` multiplies it. */
export function pixelsPerMs(trackWidth: number, durationMs: number, zoom: number): number {
  return (Math.max(1, trackWidth) / Math.max(1, durationMs)) * clampZoom(zoom);
}

/** Left offset and width (px) of a bar; a bar never gets thinner than `minWidth` so it stays visible/clickable. */
export function barBox(
  row: Pick<GanttRow, 'startMs' | 'endMs'>,
  pxPerMs: number,
  minWidth = 6,
): { left: number; width: number } {
  return {
    left: row.startMs * pxPerMs,
    width: Math.max(minWidth, (row.endMs - row.startMs) * pxPerMs),
  };
}

/** What a bar is drawn with besides its colour (state is never colour alone). */
export type BarStyle = 'solid' | 'hatched' | 'dashed' | 'striped' | 'dotted';

export function barStyleOf(state: WorkspaceMemberStateDto, tolerated: boolean): BarStyle {
  if (state === 'failed') return tolerated ? 'dotted' : 'hatched';
  if (state === 'stopped' || state === 'stopping' || state === 'skipped') return 'dashed';
  if (state === 'running' || state === 'starting' || state === 'retrying') return 'striped';
  return 'solid';
}
