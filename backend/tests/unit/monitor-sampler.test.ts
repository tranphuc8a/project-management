import { describe, expect, it } from "vitest";
import { CpuTracker } from "../../src/processes/cpu.js";
import { MonitorSampler } from "../../src/processes/sampler.js";
import type { ProcessView } from "../../src/processes/service.js";
import type { ServerEvent } from "../../src/ws/hub.js";
import type { ProcessInfo } from "../../src/host/types.js";
import { waitFor } from "../helpers/engine-fixture.js";

function proc(pid: number, cpuTimeMs: number): ProcessInfo {
  return { pid, ppid: 1, pgid: null, name: "x", commandLine: null, startedAt: 1_000, cpuTimeMs, memoryBytes: 0 };
}

describe("CpuTracker", () => {
  it("is unknown on first sight, then CPU time used over wall time and logical CPUs", () => {
    const cpu = new CpuTracker(4);
    expect(cpu.sample([proc(1, 1_000)], 10_000).get("1:1000")).toBeNull();
    // 2 s of CPU over 1 s of wall time on 4 CPUs = 50 % of the machine.
    expect(cpu.sample([proc(1, 3_000)], 11_000).get("1:1000")).toBe(50);
  });

  it("forgets processes that disappeared, so a reused PID starts fresh", () => {
    const cpu = new CpuTracker(1);
    cpu.sample([proc(1, 0)], 0);
    cpu.sample([], 1_000);
    expect(cpu.sample([proc(1, 500)], 2_000).get("1:1000")).toBeNull();
  });

  it("never reports outside 0–100 %", () => {
    const cpu = new CpuTracker(1);
    cpu.sample([proc(1, 0)], 0);
    expect(cpu.sample([proc(1, 5_000)], 1_000).get("1:1000")).toBe(100);
  });
});

describe("MonitorSampler", () => {
  function setup() {
    let inspections = 0;
    const sent: Array<{ connectionId: string; event: ServerEvent }> = [];
    const view: ProcessView = { sampledAt: 0, snapshot: [], trees: [], managed: new Map() };
    const sampler = new MonitorSampler({
      processes: {
        inspect: async () => {
          inspections++;
          return { ...view, sampledAt: Date.now() };
        },
      },
      ports: async () => [{ port: 3000 }],
      send: (connectionId, event) => {
        sent.push({ connectionId, event });
        return true;
      },
      intervalMs: 30,
    });
    return { sampler, sent, inspections: () => inspections };
  }

  it("samples nothing while nobody is subscribed (SC-010)", async () => {
    const { sampler, inspections } = setup();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(inspections()).toBe(0);
    expect(sampler.active).toBe(false);
  });

  it("sends a snapshot at once on subscribe, then periodically, only to subscribers of that topic", async () => {
    const { sampler, sent } = setup();
    sampler.subscribe("a", ["processes"]);
    sampler.subscribe("b", ["ports"]);
    await waitFor(() => sent.filter((s) => s.connectionId === "a").length >= 3, 2_000, "periodic snapshots");
    expect(sent.filter((s) => s.connectionId === "a").every((s) => s.event.type === "processes.snapshot")).toBe(true);
    expect(sent.filter((s) => s.connectionId === "b").every((s) => s.event.type === "ports.snapshot")).toBe(true);
    sampler.stop();
  });

  it("stops sampling once the last subscriber leaves", async () => {
    const { sampler, inspections } = setup();
    sampler.subscribe("a", ["processes", "ports"]);
    await waitFor(() => inspections() >= 2, 2_000, "sampling");
    sampler.connectionDropped("a");
    await new Promise((resolve) => setTimeout(resolve, 60));
    const after = inspections();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(inspections()).toBe(after);
    expect(sampler.active).toBe(false);
  });

  it("reports a failed snapshot to subscribers instead of going quiet", async () => {
    const sent: ServerEvent[] = [];
    const sampler = new MonitorSampler({
      processes: { inspect: async () => Promise.reject(new Error("PowerShell is not available")) },
      send: (_id, event) => sent.push(event) > 0,
      intervalMs: 1_000,
    });
    sampler.subscribe("a", ["processes"]);
    await waitFor(() => sent.length > 0, 2_000, "error event");
    expect(sent[0]).toMatchObject({ type: "monitor.error", topic: "processes" });
    expect(String(sent[0].message)).toContain("PowerShell is not available");
    sampler.stop();
  });
});
