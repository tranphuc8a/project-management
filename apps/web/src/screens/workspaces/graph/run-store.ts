import type {
  WorkspaceRunDto,
  WorkspaceRunHeaderDto,
  WorkspaceRunMemberDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import {
  EMPTY_VIEW,
  resolveNodeView,
  viewsEqual,
  type NodeView,
  type NodeVisualState,
  type ViewMode,
} from './node-state';

// The state of every node of the watched run, kept OUTSIDE the React Flow `nodes` array: a change
// of one member replaces one entry and wakes only that node's card (docs/design/15 §4.4, §5.9).
// Deltas arrive from the WebSocket (`workspace.node.state`); snapshots (`workspace.run`, REST poll)
// fill the same entries and never overwrite something newer.

export type RunHeader = Pick<
  WorkspaceRunHeaderDto,
  'id' | 'operation' | 'status' | 'startedAt' | 'finishedAt'
> & { summary?: WorkspaceRunHeaderDto['summary'] };

/** One member that changed state, as the live announcer wants it. */
export type NodeTransition = {
  memberId: string;
  from: NodeVisualState;
  to: NodeVisualState;
  tolerated: boolean;
};

/** A run that ended (status left `in_progress`). */
export type RunEnd = { runId: string; status: RunHeader['status'] };

type Listener = () => void;

export class RunNodeStore {
  private header: RunHeader | null = null;
  private mode: ViewMode = 'live';
  private runMembers = new Map<string, WorkspaceRunMemberDto>();
  private live = new Map<
    string,
    Pick<WorkspaceStatusDto['members'][number], 'state' | 'executionId'>
  >();
  private liveKnown = false;
  private views = new Map<string, NodeView>();
  private ids: string[] = [];
  private known = new Set<string>();
  private selected: string | null = null;
  private focused: string | null = null;
  private version = 0;
  private global = new Set<Listener>();
  private perNode = new Map<string, Set<Listener>>();
  private transitions = new Set<(items: NodeTransition[]) => void>();
  private ends = new Set<(end: RunEnd) => void>();

  // --- subscriptions (useSyncExternalStore) ---------------------------------------------------

  subscribe = (listener: Listener): (() => void) => {
    this.global.add(listener);
    return () => this.global.delete(listener);
  };

  subscribeNode(id: string, listener: Listener): () => void {
    let set = this.perNode.get(id);
    if (!set) {
      set = new Set();
      this.perNode.set(id, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.perNode.delete(id);
    };
  }

  onTransitions(listener: (items: NodeTransition[]) => void): () => void {
    this.transitions.add(listener);
    return () => this.transitions.delete(listener);
  }

  onRunEnd(listener: (end: RunEnd) => void): () => void {
    this.ends.add(listener);
    return () => this.ends.delete(listener);
  }

  // --- reads ----------------------------------------------------------------------------------

  getVersion = (): number => this.version;
  getHeader = (): RunHeader | null => this.header;
  getMode = (): ViewMode => this.mode;
  getView(id: string): NodeView {
    return this.views.get(id) ?? EMPTY_VIEW;
  }
  getSelected = (): string | null => this.selected;
  getFocused = (): string | null => this.focused;
  /** Views of the known members in the order they were registered. */
  allViews(): [string, NodeView][] {
    return this.ids.map((id) => [id, this.getView(id)]);
  }

  // --- writes ---------------------------------------------------------------------------------

  /** The members that exist (from the graph). Views of members that went away are dropped. */
  setMembers(ids: readonly string[]): void {
    const same = ids.length === this.ids.length && ids.every((id, i) => id === this.ids[i]);
    if (same) return;
    this.ids = [...ids];
    this.known = new Set(ids);
    for (const id of [...this.views.keys()]) if (!this.known.has(id)) this.views.delete(id);
    if (this.selected && !this.known.has(this.selected)) this.selected = null;
    if (this.focused && !this.known.has(this.focused)) this.focused = null;
    this.finish(this.ids, false);
    this.bump([]);
  }

  /** Sets what the canvas watches: a run (snapshot, merged by `updatedAt`) or none. */
  setRun(run: WorkspaceRunDto | null, mode: ViewMode): void {
    const changed = new Set<string>();
    const previousMode = this.mode;
    this.mode = mode;
    let headerChanged = false;
    // Only a merge into the run already watched can announce changes: opening a run, or switching
    // run or mode, redraws every node and must not read out the whole graph.
    let announce = false;
    if (!run) {
      if (this.header !== null || this.runMembers.size > 0) {
        for (const id of this.runMembers.keys()) changed.add(id);
        this.header = null;
        this.runMembers = new Map();
        headerChanged = true;
      }
    } else if (this.header?.id !== run.id) {
      this.endCheck(this.header, run);
      this.header = headerOf(run);
      this.runMembers = new Map(run.members.map((member) => [member.memberId, member]));
      for (const id of this.ids) changed.add(id);
      headerChanged = true;
    } else {
      announce = previousMode === mode;
      this.endCheck(this.header, run);
      headerChanged = this.mergeHeader(headerOf(run));
      for (const member of run.members) {
        const current = this.runMembers.get(member.memberId);
        if (current && current.updatedAt >= member.updatedAt) continue;
        this.runMembers.set(member.memberId, member);
        changed.add(member.memberId);
      }
    }
    if (previousMode !== mode) for (const id of this.ids) changed.add(id);
    const moved = this.finish([...changed], announce);
    if (headerChanged && !moved) this.bump([]);
  }

  setLive(status: WorkspaceStatusDto | undefined): void {
    if (!status) return;
    const changed: string[] = [];
    const next = new Map(status.members.map((m) => [m.memberId, m]));
    for (const id of this.ids) {
      const before = this.live.get(id);
      const after = next.get(id);
      if (before?.state !== after?.state || before?.executionId !== after?.executionId) {
        changed.push(id);
      }
    }
    this.live = next;
    this.liveKnown = true;
    this.finish(changed, true);
  }

  /**
   * Applies member deltas of a run. Returns `false` when the run is not the watched one (the caller
   * refetches the runs); a delta older than the entry it would replace is ignored.
   */
  applyNodes(runId: string, nodes: readonly WorkspaceRunMemberDto[]): boolean {
    if (this.header?.id !== runId) return false;
    const changed: string[] = [];
    for (const node of nodes) {
      const current = this.runMembers.get(node.memberId);
      if (current && current.updatedAt > node.updatedAt) continue;
      this.runMembers.set(node.memberId, node);
      changed.push(node.memberId);
    }
    this.finish(changed, true);
    return true;
  }

  /** `workspace.run.state`: the run's own state changed (members untouched). */
  applyHeader(header: RunHeader): boolean {
    if (this.header?.id !== header.id) return false;
    this.endCheck(this.header, header);
    if (this.mergeHeader(header)) this.bump([]);
    return true;
  }

  select(id: string | null): void {
    if (this.selected === id) return;
    const before = this.selected;
    this.selected = id;
    this.bump([before, id].filter((value): value is string => value !== null));
  }

  focus(id: string | null): void {
    if (this.focused === id) return;
    const before = this.focused;
    this.focused = id;
    this.bump([before, id].filter((value): value is string => value !== null));
  }

  // --- internals ------------------------------------------------------------------------------

  private endCheck(
    before: RunHeader | null,
    after: Pick<RunHeader, 'id' | 'status'> | Pick<WorkspaceRunDto, 'id' | 'status'>,
  ): void {
    if (
      before &&
      before.id === after.id &&
      before.status === 'in_progress' &&
      after.status !== 'in_progress'
    ) {
      for (const listener of this.ends) listener({ runId: after.id, status: after.status });
    }
  }

  /** Recomputes the views of `candidates`; true when any view changed (and listeners were told). */
  private finish(candidates: readonly string[], announce: boolean): boolean {
    const known = candidates.filter((id) => this.known.has(id));
    const moved: NodeTransition[] = [];
    const changed: string[] = [];
    for (const id of known) {
      const before = this.views.get(id);
      const next = resolveNodeView({
        runMember: this.runMembers.get(id),
        live: this.liveKnown ? this.live.get(id) : undefined,
        mode: this.mode,
      });
      if (before && viewsEqual(before, next)) continue;
      this.views.set(id, next);
      changed.push(id);
      if (before && before.state !== next.state) {
        moved.push({ memberId: id, from: before.state, to: next.state, tolerated: next.tolerated });
      }
    }
    if (changed.length > 0) this.bump(changed);
    if (announce && moved.length > 0) for (const listener of this.transitions) listener(moved);
    return changed.length > 0;
  }

  /** Merges header fields; false (and the same object kept) when nothing differs. */
  private mergeHeader(next: RunHeader): boolean {
    const current = this.header;
    if (!current) {
      this.header = next;
      return true;
    }
    const merged = { ...current, ...next };
    const same =
      merged.status === current.status &&
      merged.finishedAt === current.finishedAt &&
      merged.startedAt === current.startedAt &&
      merged.operation === current.operation &&
      JSON.stringify(merged.summary) === JSON.stringify(current.summary);
    if (same) return false;
    this.header = merged;
    return true;
  }

  private bump(ids: readonly string[]): void {
    this.version += 1;
    for (const id of ids) {
      const set = this.perNode.get(id);
      if (set) for (const listener of [...set]) listener();
    }
    for (const listener of [...this.global]) listener();
  }
}

function headerOf(run: WorkspaceRunDto): RunHeader {
  return {
    id: run.id,
    operation: run.operation,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    summary: run.summary,
  };
}

export type StateCounts = {
  total: number;
  succeeded: number;
  running: number;
  starting: number;
  retrying: number;
  waiting: number;
  failed: number;
  blocked: number;
  skipped: number;
  stopped: number;
  idle: number;
};

/** How many nodes are in each group, for the run bar (a failed node counts once, as failed). */
export function countStates(views: Iterable<NodeView>): StateCounts {
  const counts: StateCounts = {
    total: 0,
    succeeded: 0,
    running: 0,
    starting: 0,
    retrying: 0,
    waiting: 0,
    failed: 0,
    blocked: 0,
    skipped: 0,
    stopped: 0,
    idle: 0,
  };
  for (const view of views) {
    counts.total += 1;
    switch (view.state) {
      case 'succeeded':
        counts.succeeded += 1;
        break;
      case 'running':
        counts.running += 1;
        break;
      case 'starting':
      case 'stopping':
        counts.starting += 1;
        break;
      case 'retrying':
        counts.retrying += 1;
        break;
      case 'pending':
      case 'queued':
        counts.waiting += 1;
        break;
      case 'failed':
        counts.failed += 1;
        break;
      case 'blocked':
        counts.blocked += 1;
        break;
      case 'skipped':
        counts.skipped += 1;
        break;
      case 'stopped':
        counts.stopped += 1;
        break;
      default:
        counts.idle += 1;
    }
  }
  return counts;
}
