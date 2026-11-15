import { describe, expect, it } from "vitest";
import { indexSnapshot, startedBy, subtree, type KilledProcess } from "../../src/host/process-tree.js";
import type { ProcessInfo } from "../../src/host/types.js";

function proc(pid: number, ppid: number, startedAt: number, name = `p${pid}`): ProcessInfo {
  return { pid, ppid, pgid: null, name, commandLine: null, startedAt, cpuTimeMs: 0, memoryBytes: 0 };
}

describe("subtree", () => {
  it("includes every descendant, parents before children", () => {
    const snapshot = [proc(10, 1, 100), proc(11, 10, 110), proc(12, 11, 120), proc(13, 10, 130), proc(99, 1, 50)];
    const pids = subtree(snapshot[0], indexSnapshot(snapshot)).map((p) => p.pid);
    expect(pids).toEqual([10, 11, 13, 12]);
  });

  it("excludes a process whose parent PID was reused after it started (stale parent)", () => {
    // 20 died; its child 21 lives on naming 20 as parent; then an unrelated process got PID 20.
    const snapshot = [proc(20, 1, 500, "new-owner-of-20"), proc(21, 20, 300, "stale-child"), proc(22, 20, 600, "real-child")];
    const pids = subtree(snapshot[0], indexSnapshot(snapshot)).map((p) => p.pid);
    expect(pids).toEqual([20, 22]);
  });

  it("survives a parent-PID cycle", () => {
    const snapshot = [proc(1, 2, 100), proc(2, 1, 100)];
    expect(subtree(snapshot[0], indexSnapshot(snapshot)).map((p) => p.pid).sort()).toEqual([1, 2]);
  });
});

describe("startedBy (what a terminated process left running)", () => {
  it("finds children started between the parent's start and its termination, with their descendants", () => {
    const killed = new Map<number, KilledProcess>([[100, { startedAt: 1_000, killedAt: 5_000 }]]);
    const snapshot = [proc(200, 100, 2_000), proc(201, 200, 2_500), proc(300, 1, 900)];
    expect(startedBy(snapshot, killed).map((p) => p.pid).sort()).toEqual([200, 201]);
  });

  it("never includes a process that only carries a stale parent PID", () => {
    // PID 100 belonged to an older process whose child 150 started before ours existed.
    const killed = new Map<number, KilledProcess>([[100, { startedAt: 1_000, killedAt: 5_000 }]]);
    const snapshot = [proc(150, 100, 400, "stale"), proc(151, 150, 450, "stale-grandchild")];
    expect(startedBy(snapshot, killed)).toEqual([]);
  });

  it("never includes children of a process that reused the PID after ours was killed", () => {
    const killed = new Map<number, KilledProcess>([[100, { startedAt: 1_000, killedAt: 5_000 }]]);
    const snapshot = [proc(100, 1, 6_000, "new-owner"), proc(400, 100, 7_000, "its-child")];
    expect(startedBy(snapshot, killed)).toEqual([]);
  });

  it("leaves out processes that are already in the killed set", () => {
    const killed = new Map<number, KilledProcess>([
      [100, { startedAt: 1_000, killedAt: 5_000 }],
      [200, { startedAt: 2_000, killedAt: 5_000 }],
    ]);
    const snapshot = [proc(200, 100, 2_000), proc(300, 200, 3_000)];
    expect(startedBy(snapshot, killed).map((p) => p.pid)).toEqual([300]);
  });
});
