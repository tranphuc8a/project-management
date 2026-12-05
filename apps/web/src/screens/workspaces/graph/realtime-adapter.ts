import {
  WORKSPACE_MEMBER_LIVE_EVENT,
  WORKSPACE_NODE_STATE_EVENT,
  WORKSPACE_RUN_EVENT,
  WORKSPACE_RUN_STATE_EVENT,
  type RealtimeEnvelope,
  type WorkspaceMemberLiveDto,
  type WorkspaceRunDto,
  type WorkspaceRunHeaderDto,
  type WorkspaceRunMemberDto,
  type WorkspaceStatusDto,
} from '@dwp/contracts';

// Adapter between the `workspace:<id>` realtime topic and the canvas (docs/design/15 §3.5).
// The server sends deltas per node (`workspace.node.state`), the run's own state
// (`workspace.run.state`), live state outside runs (`workspace.member.live`) and, coalesced, the
// full snapshot (`workspace.run`) that repairs any gap. Everything here is idempotent and
// tolerant of reordering: an entry is replaced only by one that is not older.

export type WorkspaceEvent =
  | { kind: 'snapshot'; run: WorkspaceRunDto }
  | { kind: 'node'; runId: string; node: WorkspaceRunMemberDto }
  | { kind: 'header'; run: WorkspaceRunHeaderDto }
  | { kind: 'live'; members: WorkspaceMemberLiveDto[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The event as a typed value, or null for another type of event or a malformed payload. */
export function parseWorkspaceEvent(event: RealtimeEnvelope): WorkspaceEvent | null {
  const data: unknown = event.data;
  if (!isRecord(data)) return null;
  switch (event.type) {
    case WORKSPACE_RUN_EVENT: {
      const run = data.run;
      return isRecord(run) && typeof run.id === 'string' && Array.isArray(run.members)
        ? { kind: 'snapshot', run: run as unknown as WorkspaceRunDto }
        : null;
    }
    case WORKSPACE_NODE_STATE_EVENT: {
      const node = data.node;
      return typeof data.runId === 'string' &&
        isRecord(node) &&
        typeof node.memberId === 'string' &&
        typeof node.state === 'string'
        ? { kind: 'node', runId: data.runId, node: node as unknown as WorkspaceRunMemberDto }
        : null;
    }
    case WORKSPACE_RUN_STATE_EVENT: {
      const run = data.run;
      return isRecord(run) && typeof run.id === 'string' && typeof run.status === 'string'
        ? { kind: 'header', run: run as unknown as WorkspaceRunHeaderDto }
        : null;
    }
    case WORKSPACE_MEMBER_LIVE_EVENT:
      return Array.isArray(data.members)
        ? { kind: 'live', members: data.members as WorkspaceMemberLiveDto[] }
        : null;
    default:
      return null;
  }
}

/**
 * Puts deltas of one run into a list of runs. Returns the same array when nothing changed, and
 * `null` when the run is not in the list (the caller refetches). A node older than the cached one
 * is ignored; a node the run did not have yet is added.
 */
export function applyNodesToRuns(
  runs: readonly WorkspaceRunDto[] | undefined,
  runId: string,
  nodes: readonly WorkspaceRunMemberDto[],
): WorkspaceRunDto[] | null {
  if (!runs) return null;
  const index = runs.findIndex((run) => run.id === runId);
  if (index < 0) return null;
  const run = runs[index] as WorkspaceRunDto;
  const members = [...run.members];
  let changed = false;
  for (const node of nodes) {
    const at = members.findIndex((member) => member.memberId === node.memberId);
    if (at < 0) {
      members.push(node);
      changed = true;
    } else if ((members[at] as WorkspaceRunMemberDto).updatedAt <= node.updatedAt) {
      if (members[at] !== node) changed = true;
      members[at] = node;
    }
  }
  if (!changed) return runs as WorkspaceRunDto[];
  const next = [...runs];
  next[index] = { ...run, members };
  return next;
}

/** Merges the run's own fields (status, summary, ...) keeping its members; null if unknown. */
export function applyHeaderToRuns(
  runs: readonly WorkspaceRunDto[] | undefined,
  header: WorkspaceRunHeaderDto,
): WorkspaceRunDto[] | null {
  if (!runs) return null;
  const index = runs.findIndex((run) => run.id === header.id);
  if (index < 0) return null;
  const next = [...runs];
  next[index] = { ...(runs[index] as WorkspaceRunDto), ...header };
  return next;
}

/** Merges live updates of some members into the status read (unknown members are ignored). */
export function applyLiveToStatus(
  status: WorkspaceStatusDto | undefined,
  members: readonly WorkspaceMemberLiveDto[],
): WorkspaceStatusDto | undefined {
  if (!status) return status;
  const byId = new Map(members.map((member) => [member.memberId, member]));
  let changed = false;
  const next = status.members.map((entry) => {
    const update = byId.get(entry.memberId);
    if (!update) return entry;
    if (
      update.state === entry.state &&
      update.executionId === entry.executionId &&
      update.lastState === entry.lastState
    ) {
      return entry;
    }
    changed = true;
    return {
      ...entry,
      state: update.state,
      executionId: update.executionId,
      lastState: update.lastState as WorkspaceStatusDto['members'][number]['lastState'],
    };
  });
  return changed ? { ...status, members: next } : status;
}

// --- coalescing --------------------------------------------------------------------------------

export type Scheduler = {
  request: (callback: () => void) => unknown;
  cancel: (handle: unknown) => void;
};

export const frameScheduler: Scheduler = {
  request: (callback) =>
    typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(callback)
      : setTimeout(callback, 16),
  cancel: (handle) =>
    typeof cancelAnimationFrame === 'function'
      ? cancelAnimationFrame(handle as number)
      : clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Collects items and hands them over once per frame, so a burst of deltas (200 nodes starting)
 * renders once instead of 200 times. `dispose` drops what has not been flushed.
 */
export class FrameBatcher<T> {
  private items: T[] = [];
  private handle: unknown = null;
  private readonly flushItems: (items: T[]) => void;
  private readonly scheduler: Scheduler;

  constructor(flushItems: (items: T[]) => void, scheduler: Scheduler = frameScheduler) {
    this.flushItems = flushItems;
    this.scheduler = scheduler;
  }

  push(item: T): void {
    this.items.push(item);
    if (this.handle !== null) return;
    this.handle = this.scheduler.request(() => {
      this.handle = null;
      this.flush();
    });
  }

  flush(): void {
    if (this.handle !== null) {
      this.scheduler.cancel(this.handle);
      this.handle = null;
    }
    if (this.items.length === 0) return;
    const batch = this.items;
    this.items = [];
    this.flushItems(batch);
  }

  dispose(): void {
    if (this.handle !== null) this.scheduler.cancel(this.handle);
    this.handle = null;
    this.items = [];
  }
}

/** The newest delta per member of a batch (a node that changed twice in a frame shows its last). */
export function lastPerMember(nodes: readonly WorkspaceRunMemberDto[]): WorkspaceRunMemberDto[] {
  const latest = new Map<string, WorkspaceRunMemberDto>();
  for (const node of nodes) {
    const current = latest.get(node.memberId);
    if (!current || current.updatedAt <= node.updatedAt) latest.set(node.memberId, node);
  }
  return [...latest.values()];
}
