import { describe, expect, it } from "vitest";
import {
  buildManagedTrees,
  flatten,
  type ManagedNode,
  type ManagedRoot,
  type OrphanCandidate,
  type ProcessOwner,
} from "../../src/processes/tree.js";
import type { ProcessInfo } from "../../src/host/types.js";

function proc(pid: number, ppid: number, startedAt: number, pgid: number | null = null): ProcessInfo {
  return { pid, ppid, pgid, name: `p${pid}`, commandLine: null, startedAt, cpuTimeMs: 0, memoryBytes: 0 };
}

const executionOwner = (executionId: number): ProcessOwner => ({
  kind: "execution",
  executionId,
  actionId: 1,
  actionName: "Dev server",
  projectId: 1,
  projectName: "web",
});
const terminalOwner: ProcessOwner = { kind: "terminal", sessionId: "s1", profileName: "PowerShell", projectId: null };

function executionRoot(pid: number, spawnedAt: number, executionId = 1): ManagedRoot {
  return { pid, spawnedAt, role: "execution-root", owner: executionOwner(executionId) };
}

const pidsOf = (trees: ManagedNode[]) => trees.flatMap(flatten).map((n) => n.info.pid).sort((a, b) => a - b);
const NOW = 1_000_000;

describe("buildManagedTrees — what is running now (US1)", () => {
  it("nests every descendant under its execution or terminal, and nothing else", () => {
    const snapshot = [
      proc(100, 1, 10_000),
      proc(101, 100, 10_100),
      proc(102, 101, 10_200),
      proc(200, 1, 20_000),
      proc(201, 200, 20_500),
      proc(999, 1, 5_000),
    ];
    const roots: ManagedRoot[] = [
      executionRoot(100, 10_000),
      { pid: 200, spawnedAt: 20_000, role: "terminal-shell", owner: terminalOwner },
    ];
    const { trees } = buildManagedTrees(snapshot, roots, [], NOW);

    expect(trees).toHaveLength(2);
    expect(trees[0]).toMatchObject({ role: "execution-root", status: "running", owner: executionOwner(1) });
    expect(trees[0].children[0].info.pid).toBe(101);
    expect(trees[0].children[0].children[0]).toMatchObject({ role: "descendant", info: { pid: 102 } });
    expect(trees[1]).toMatchObject({ role: "terminal-shell", owner: terminalOwner });
    expect(pidsOf(trees)).toEqual([100, 101, 102, 200, 201]);
  });

  it("does not claim a root PID that now belongs to a process started at another time", () => {
    const snapshot = [proc(100, 1, 50_000)];
    expect(buildManagedTrees(snapshot, [executionRoot(100, 10_000)], [], NOW).trees).toEqual([]);
  });

  it("does not adopt a process whose parent PID is stale (it started before the root)", () => {
    const snapshot = [proc(100, 1, 10_000), proc(150, 100, 9_000)];
    expect(pidsOf(buildManagedTrees(snapshot, [executionRoot(100, 10_000)], [], NOW).trees)).toEqual([100]);
  });

  it("keeps attributing a process whose parent exited, from what an earlier snapshot showed", () => {
    // 101 exited; 102 still names it as parent, so it is unreachable from the root.
    const snapshot = [proc(100, 1, 10_000), proc(102, 101, 10_200)];
    const lineage = new Map([["102:10200", executionOwner(1)]]);
    const { trees } = buildManagedTrees(snapshot, [executionRoot(100, 10_000)], [], NOW, lineage);
    expect(trees.map((t) => [t.info.pid, t.status])).toEqual([
      [100, "running"],
      [102, "orphaned"],
    ]);
  });
});

describe("buildManagedTrees — orphans of ended executions (US2)", () => {
  function candidate(overrides: Partial<OrphanCandidate> = {}): OrphanCandidate {
    return {
      executionId: 7,
      processPid: 100,
      processStartedAt: 10_000,
      endedAt: 60_000,
      owner: executionOwner(7),
      ...overrides,
    };
  }

  it("finds an interrupted execution's own process if it is still alive, with its tree", () => {
    const snapshot = [proc(100, 1, 10_050), proc(101, 100, 70_000)];
    const { trees, settled } = buildManagedTrees(snapshot, [], [candidate()], NOW);
    expect(trees).toHaveLength(1);
    expect(trees[0]).toMatchObject({ role: "execution-root", status: "orphaned", owner: executionOwner(7) });
    expect(trees[0].children[0]).toMatchObject({ status: "orphaned", info: { pid: 101 } });
    expect(settled).toEqual([]);
  });

  it("finds children that named the dead process as parent and started while it ran (Windows)", () => {
    const snapshot = [proc(300, 100, 20_000), proc(301, 300, 25_000)];
    const { trees } = buildManagedTrees(snapshot, [], [candidate()], NOW);
    expect(trees.map((t) => t.info.pid)).toEqual([300]);
    expect(pidsOf(trees)).toEqual([300, 301]);
    expect(trees[0]).toMatchObject({ role: "descendant", status: "orphaned" });
  });

  it("never claims what a process that reused the PID started, nor that process itself", () => {
    // PID 100 now belongs to a process started after the execution ended; 400 is its child.
    const snapshot = [proc(100, 1, 70_000), proc(400, 100, 71_000)];
    const { trees, settled } = buildManagedTrees(snapshot, [], [candidate()], NOW);
    expect(trees).toEqual([]);
    expect(settled).toEqual([7]);
  });

  it("never claims a child of the reused PID even if it started inside the execution's lifetime", () => {
    // The execution's process died early; PID 100 was reused at 30_000, and 401 was started by that process.
    const snapshot = [proc(100, 1, 30_000), proc(401, 100, 40_000)];
    expect(buildManagedTrees(snapshot, [], [candidate()], NOW).trees).toEqual([]);
  });

  it("finds members of the dead process's group (Linux re-parents them to init)", () => {
    const snapshot = [proc(500, 1, 20_000, 100), proc(501, 1, 15_000, 501)];
    const { trees } = buildManagedTrees(snapshot, [], [candidate()], NOW);
    expect(pidsOf(trees)).toEqual([500]);
  });

  it("settles a candidate that left nothing running", () => {
    const { trees, settled } = buildManagedTrees([proc(999, 1, 5_000)], [], [candidate()], NOW);
    expect(trees).toEqual([]);
    expect(settled).toEqual([7]);
  });

  it("does not judge a candidate that ended after the snapshot was taken", () => {
    const snapshot = [proc(100, 1, 10_000)];
    const { trees, settled } = buildManagedTrees(snapshot, [], [candidate({ endedAt: NOW + 1 })], NOW);
    expect(trees).toEqual([]);
    expect(settled).toEqual([]);
  });

  it("shows a process only once even when several rules match it", () => {
    const snapshot = [proc(300, 100, 20_000, 100), proc(301, 300, 25_000, 100)];
    expect(pidsOf(buildManagedTrees(snapshot, [], [candidate()], NOW).trees)).toEqual([300, 301]);
  });
});
