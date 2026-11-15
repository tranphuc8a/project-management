import type { ProcessInfo } from "./types.js";

/**
 * Parent/child walking over a process snapshot, shared by the platform
 * adapters and the process views.
 *
 * A parent PID alone is not proof of parenthood: Windows never re-parents
 * orphans, so a process can keep naming a parent that died long ago — and that
 * PID may since have been given to an unrelated process. A child therefore only
 * counts if it started no earlier than its parent.
 */
export interface SnapshotIndex {
  byPid: Map<number, ProcessInfo>;
  byParent: Map<number, ProcessInfo[]>;
}

export function indexSnapshot(snapshot: ProcessInfo[]): SnapshotIndex {
  const byPid = new Map<number, ProcessInfo>();
  const byParent = new Map<number, ProcessInfo[]>();
  for (const info of snapshot) {
    byPid.set(info.pid, info);
    const siblings = byParent.get(info.ppid);
    if (siblings) siblings.push(info);
    else byParent.set(info.ppid, [info]);
  }
  return { byPid, byParent };
}

export function childrenOf(parent: ProcessInfo, index: SnapshotIndex): ProcessInfo[] {
  return (index.byParent.get(parent.pid) ?? []).filter(
    (child) => child.pid !== parent.pid && child.startedAt >= parent.startedAt,
  );
}

/** A process that was terminated: when it started, and when it was killed. */
export interface KilledProcess {
  startedAt: number;
  killedAt: number;
}

/**
 * What the killed processes had started and left running: processes naming one
 * of them as parent that started after it and before it was killed — plus
 * their own descendants. A process that only carries a stale parent PID (its
 * real parent died before that PID was reused) started too early to qualify.
 */
export function startedBy(snapshot: ProcessInfo[], killed: Map<number, KilledProcess>): ProcessInfo[] {
  const index = indexSnapshot(snapshot);
  const children = snapshot.filter((p) => {
    const parent = killed.get(p.ppid);
    return !killed.has(p.pid) && parent !== undefined && p.startedAt >= parent.startedAt && p.startedAt <= parent.killedAt;
  });
  const result = new Map<number, ProcessInfo>();
  for (const child of children) {
    for (const p of subtree(child, index)) if (!killed.has(p.pid)) result.set(p.pid, p);
  }
  return [...result.values()];
}

/** `root` followed by every descendant, each parent before its children. */
export function subtree(root: ProcessInfo, index: SnapshotIndex): ProcessInfo[] {
  const result: ProcessInfo[] = [];
  const seen = new Set<number>();
  const pending = [root];
  while (pending.length > 0) {
    const next = pending.shift()!;
    if (seen.has(next.pid)) continue;
    seen.add(next.pid);
    result.push(next);
    pending.push(...childrenOf(next, index));
  }
  return result;
}
