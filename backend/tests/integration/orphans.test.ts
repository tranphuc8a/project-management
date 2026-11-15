import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { host } from "../../src/host/index.js";
import { TerminalProfileRepository } from "../../src/terminal-profiles/repository.js";
import { TerminalSessionRegistry } from "../../src/terminals/sessions.js";
import { ProcessService } from "../../src/processes/service.js";
import { ProcessControl } from "../../src/processes/control.js";
import { flatten } from "../../src/processes/tree.js";
import { reconcileInterruptedExecutions } from "../../src/executions/reconcile.js";
import { createEngineFixture, waitFor } from "../helpers/engine-fixture.js";

describe("Orphaned processes with real processes (US2)", () => {
  const f = createEngineFixture();
  const terminals = new TerminalSessionRegistry({
    host,
    terminalProfiles: new TerminalProfileRepository(f.db),
    projects: f.projects,
    send: () => true,
  });
  const processes = new ProcessService({
    processHost: host.process,
    engine: f.engine,
    terminals,
    executions: f.executions,
    actions: f.actions,
    projects: f.projects,
  });
  const control = new ProcessControl({ processes, processHost: host.process, engine: f.engine, terminals });
  const strays: number[] = [];

  afterAll(async () => {
    await f.engine.shutdown();
    for (const pid of strays) {
      try {
        process.kill(pid);
      } catch {
        // Already gone.
      }
    }
    host.process.dispose();
  });

  async function managed() {
    return (await processes.inspect()).trees.flatMap(flatten);
  }

  /** A process started by the test itself — standing in for one a previous backend run started. */
  function idleProcess(): { child: ChildProcess; spawnedAt: number } {
    const spawnedAt = Date.now();
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
    strays.push(child.pid!);
    return { child, spawnedAt };
  }

  /** An execution row as a backend that crashed would have left it: running, with its process recorded. */
  function interruptedExecution(pid: number, processStartedAt: number, name: string) {
    const action = f.nodeAction(name, "");
    const execution = f.executions.create({ actionId: action.id });
    f.executions.update(execution.id, {
      state: "running",
      pid,
      processPid: pid,
      processStartedAt: new Date(processStartedAt).toISOString(),
      startedAt: new Date(processStartedAt).toISOString(),
    });
    return execution.id;
  }

  it("lists a child left behind by an action that exited, and Stop removes it (FR-012)", async () => {
    // What really outlives its parent: on Windows a child sharing the parent's console
    // ends with it, so a leftover is a detached one; on Linux a plain child survives
    // and stays in the action's process group.
    const childOptions = process.platform === "win32" ? "{ stdio: 'ignore', detached: true, windowsHide: true }" : "{ stdio: 'ignore' }";
    const script =
      `const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], ${childOptions});` +
      "c.unref(); console.log('CHILD=' + c.pid);";
    const action = f.nodeAction("leaves-a-child", script);
    const { id } = f.engine.trigger(action.id);
    expect((await f.waitForTerminal(id)).state).toBe("succeeded");
    const childPid = Number(f.executions.getOutput(id).lines.find((l) => l.text.startsWith("CHILD="))!.text.split("=")[1]);
    strays.push(childPid);

    const orphan = (await managed()).find((n) => n.info.pid === childPid);
    expect(orphan).toMatchObject({ status: "orphaned", owner: { kind: "execution", executionId: id, actionName: "leaves-a-child" } });

    await control.stop({ pid: orphan!.info.pid, startedAt: orphan!.info.startedAt }, { force: false });
    await waitFor(() => !host.process.isAlive(childPid), 10_000, "orphan gone");
    expect((await managed()).some((n) => n.info.pid === childPid)).toBe(false);
    expect(f.executions.listOrphanCandidates().map((c) => c.executionId)).not.toContain(id);
  }, 60_000);

  it("after a backend restart, recognizes a still-running process of an interrupted execution (SC-004)", async () => {
    const { child, spawnedAt } = idleProcess();
    await waitFor(() => child.pid !== undefined, 5_000, "process started");
    const id = interruptedExecution(child.pid!, spawnedAt, "survives-restart");

    reconcileInterruptedExecutions(f.executions);
    expect(f.executions.get(id).state).toBe("failed");

    const found = (await managed()).find((n) => n.info.pid === child.pid);
    expect(found).toMatchObject({
      role: "execution-root",
      status: "orphaned",
      owner: { kind: "execution", executionId: id, actionName: "survives-restart" },
    });
    // Reconciliation itself never kills it.
    expect(host.process.isAlive(child.pid!)).toBe(true);

    await control.stop({ pid: found!.info.pid, startedAt: found!.info.startedAt }, { force: true });
    await waitFor(() => !host.process.isAlive(child.pid!), 10_000, "stopped");
  }, 60_000);

  it("never claims a process whose PID matches but whose start time does not (PID reuse, SC-004)", async () => {
    const { child, spawnedAt } = idleProcess();
    await waitFor(() => child.pid !== undefined, 5_000, "process started");
    // Recorded as started an hour earlier: the live process with this PID is someone else's.
    const id = interruptedExecution(child.pid!, spawnedAt - 3_600_000, "pid-reused");
    reconcileInterruptedExecutions(f.executions);

    expect((await managed()).some((n) => n.info.pid === child.pid)).toBe(false);
    // Nothing of its own survives, so it is no longer checked.
    expect(f.executions.listOrphanCandidates().map((c) => c.executionId)).not.toContain(id);
    await expect(
      control.stop({ pid: child.pid!, startedAt: (await host.process.snapshot()).find((p) => p.pid === child.pid)!.startedAt }, { force: true }),
    ).rejects.toThrow("did not start");
    expect(host.process.isAlive(child.pid!)).toBe(true);
  }, 60_000);
});
