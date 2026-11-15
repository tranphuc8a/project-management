import type { ProcessInfo } from "../host/types.js";
import { childrenOf, indexSnapshot, type SnapshotIndex } from "../host/process-tree.js";

/**
 * Which processes in a snapshot are the portal's (spec.md US1/US2). Pure: the
 * snapshot, the roots, and the orphan candidates come in; trees come out.
 */

/** A process with the recorded PID that started within this of the spawn time is the one spawned. */
export const IDENTITY_TOLERANCE_MS = 2_000;

export type ProcessOwner =
  | {
      kind: "execution";
      executionId: number;
      actionId: number;
      actionName: string;
      projectId: number;
      projectName: string;
    }
  | { kind: "terminal"; sessionId: string; profileName: string; projectId: number | null };

export type ProcessRole = "execution-root" | "terminal-shell" | "descendant";
export type ProcessStatus = "running" | "orphaned";

export interface ManagedNode {
  info: ProcessInfo;
  role: ProcessRole;
  status: ProcessStatus;
  owner: ProcessOwner;
  children: ManagedNode[];
}

/** A process the portal has running right now. */
export interface ManagedRoot {
  pid: number;
  /** Epoch ms just before it was spawned. */
  spawnedAt: number;
  role: "execution-root" | "terminal-shell";
  owner: ProcessOwner;
}

/** An ended execution whose processes may have outlived it. */
export interface OrphanCandidate {
  executionId: number;
  processPid: number;
  /** Epoch ms. */
  processStartedAt: number;
  /** Epoch ms; for an execution interrupted by a restart, when the restart noticed. */
  endedAt: number;
  owner: ProcessOwner;
}

export interface ManagedTrees {
  trees: ManagedNode[];
  /** Candidates that provably left nothing running — their check can stop. */
  settled: number[];
}

export function identityKey(info: Pick<ProcessInfo, "pid" | "startedAt">): string {
  return `${info.pid}:${info.startedAt}`;
}

export function isSameProcess(info: ProcessInfo, spawnedAt: number): boolean {
  return Math.abs(info.startedAt - spawnedAt) <= IDENTITY_TOLERANCE_MS;
}

/**
 * @param takenAt when the snapshot was requested. A candidate that ended after
 *   that cannot be judged from this snapshot (its processes were legitimately
 *   alive then), so it is left for the next one.
 * @param lineage owners of processes seen in earlier snapshots. A process whose
 *   parent has exited can no longer be reached by walking parent PIDs (Windows
 *   never re-parents), but it is still the portal's.
 */
export function buildManagedTrees(
  snapshot: ProcessInfo[],
  roots: ManagedRoot[],
  candidates: OrphanCandidate[],
  takenAt: number,
  lineage: Map<string, ProcessOwner> = new Map(),
): ManagedTrees {
  const index = indexSnapshot(snapshot);
  const claimed = new Set<number>();
  const trees: ManagedNode[] = [];
  const grow = (info: ProcessInfo, role: ProcessRole, status: ProcessStatus, owner: ProcessOwner) =>
    trees.push(toNode(info, role, status, owner, index, claimed));

  for (const root of roots) {
    const info = index.byPid.get(root.pid);
    if (info && !claimed.has(info.pid) && isSameProcess(info, root.spawnedAt)) grow(info, root.role, "running", root.owner);
  }

  const settled: number[] = [];
  for (const candidate of candidates) {
    if (candidate.endedAt > takenAt) continue;
    const survivors = survivorsOf(candidate, snapshot, index).filter((s) => !claimed.has(s.info.pid));
    if (survivors.length === 0) {
      settled.push(candidate.executionId);
      continue;
    }
    for (const survivor of survivors) {
      if (!claimed.has(survivor.info.pid)) grow(survivor.info, survivor.role, "orphaned", candidate.owner);
    }
  }

  const remembered = snapshot
    .filter((info) => !claimed.has(info.pid) && lineage.has(identityKey(info)))
    .sort((a, b) => a.startedAt - b.startedAt);
  for (const info of remembered) {
    if (!claimed.has(info.pid)) grow(info, "descendant", "orphaned", lineage.get(identityKey(info))!);
  }

  return { trees, settled };
}

/**
 * What an ended execution left running (research.md "Finding descendants and
 * orphans"), oldest first so parents are claimed before their children:
 * - its own process, if a process with that PID *and* start time is alive;
 * - processes naming it as parent that started while it ran (Windows keeps the
 *   dead parent's PID; the time window rules out children of a later process
 *   that reused the PID);
 * - members of its process group (Linux re-parents orphans to init, but they
 *   keep the group the execution's process led).
 */
function survivorsOf(
  candidate: OrphanCandidate,
  snapshot: ProcessInfo[],
  index: SnapshotIndex,
): Array<{ info: ProcessInfo; role: ProcessRole }> {
  const { processPid, processStartedAt, endedAt } = candidate;
  const holder = index.byPid.get(processPid);
  const own = holder && isSameProcess(holder, processStartedAt) ? holder : null;
  // Someone else holds the PID now: what they started is theirs.
  const reusedSince = holder && !own ? holder.startedAt : Number.POSITIVE_INFINITY;

  const earliest = processStartedAt - IDENTITY_TOLERANCE_MS;
  const latest = endedAt + IDENTITY_TOLERANCE_MS;
  const others = snapshot
    .filter((p) => {
      if (p.pid === processPid || p.startedAt < earliest || p.startedAt >= reusedSince) return false;
      const namedParent = p.ppid === processPid && p.startedAt <= latest;
      const sameGroup = p.pgid !== null && p.pgid === processPid;
      return namedParent || sameGroup;
    })
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((info) => ({ info, role: "descendant" as const }));
  // Its own process first: everything reachable from it is claimed as its subtree.
  return own ? [{ info: own, role: "execution-root" }, ...others] : others;
}

function toNode(
  info: ProcessInfo,
  role: ProcessRole,
  status: ProcessStatus,
  owner: ProcessOwner,
  index: SnapshotIndex,
  claimed: Set<number>,
): ManagedNode {
  claimed.add(info.pid);
  const children: ManagedNode[] = [];
  for (const child of childrenOf(info, index)) {
    if (!claimed.has(child.pid)) children.push(toNode(child, "descendant", status, owner, index, claimed));
  }
  return { info, role, status, owner, children };
}

/** The node and everything under it. */
export function flatten(node: ManagedNode): ManagedNode[] {
  return [node, ...node.children.flatMap(flatten)];
}
