import { beforeEach, describe, expect, it } from "vitest";
import { receiveMonitorEvent, setMonitorMessenger, subscribeMonitor, useMonitor } from "../../src/state/monitor";
import type { ManagedProcess } from "../../src/api/processes";

const process: ManagedProcess = {
  pid: 10,
  ppid: 1,
  name: "node.exe",
  commandLine: "node server.js",
  startedAt: 1_000,
  cpuPercent: null,
  memoryBytes: 1024,
  role: "execution-root",
  status: "running",
  owner: { kind: "execution", executionId: 1, actionId: 1, actionName: "Dev", projectId: 1, projectName: "web" },
  children: [],
};

describe("monitor store", () => {
  let sent: Array<{ type: string; topics?: unknown }>;

  beforeEach(() => {
    sent = [];
    setMonitorMessenger((message) => sent.push(message) > 0);
    useMonitor.setState({ processes: null, ports: null, sampledAt: {}, errors: {} });
  });

  it("subscribes once for the first screen and unsubscribes after the last one leaves", () => {
    const first = subscribeMonitor("processes");
    const second = subscribeMonitor("processes");
    expect(sent).toEqual([{ type: "monitor.subscribe", topics: ["processes"] }]);

    first();
    first(); // releasing twice must not count twice
    expect(sent).toHaveLength(1);
    second();
    expect(sent[1]).toEqual({ type: "monitor.unsubscribe", topics: ["processes"] });
  });

  it("keeps the latest snapshot and clears an earlier error for that topic", () => {
    receiveMonitorEvent({ type: "monitor.error", topic: "processes", message: "unavailable" });
    expect(useMonitor.getState().errors.processes).toBe("unavailable");

    receiveMonitorEvent({ type: "processes.snapshot", sampledAt: 5, processes: [process] });
    const state = useMonitor.getState();
    expect(state.processes).toEqual([process]);
    expect(state.sampledAt.processes).toBe(5);
    expect(state.errors.processes).toBeUndefined();
  });

  it("keeps processes and ports separate", () => {
    receiveMonitorEvent({ type: "ports.snapshot", sampledAt: 7, ports: [] });
    expect(useMonitor.getState()).toMatchObject({ processes: null, ports: [] });
  });
});
