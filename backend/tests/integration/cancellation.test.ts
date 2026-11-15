import { describe, expect, it } from "vitest";
import { host } from "../../src/host/index.js";
import { createEngineFixture, waitFor } from "../helpers/engine-fixture.js";

// A parent that spawns a long-lived child and reports the child's PID, then idles forever.
const PARENT_WITH_CHILD = [
  "const { spawn } = require('child_process');",
  "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
  "console.log('CHILD_PID=' + child.pid);",
  "setInterval(() => {}, 1000);",
].join("\n");

function childPidOf(f: ReturnType<typeof createEngineFixture>, executionId: number): number | null {
  const line = f.executions.getOutput(executionId).lines.find((l) => l.text.startsWith("CHILD_PID="));
  return line ? Number(line.text.split("=")[1]) : null;
}

describe("Cancellation and timeouts with real processes (US3)", () => {
  it("cancelling terminates the process and the child it spawned (SC-003)", async () => {
    const f = createEngineFixture();
    const { id } = f.engine.trigger(f.nodeAction("tree", PARENT_WITH_CHILD).id);

    await waitFor(() => childPidOf(f, id) !== null);
    const parentPid = f.executions.get(id).pid!;
    const childPid = childPidOf(f, id)!;
    expect(host.process.isAlive(parentPid)).toBe(true);
    expect(host.process.isAlive(childPid)).toBe(true);

    expect(f.engine.cancel(id)).toEqual({ cancelled: true });

    const finished = await f.waitForTerminal(id);
    expect(finished).toMatchObject({ state: "cancelled", cancelRequested: true, pid: null });
    await waitFor(() => !host.process.isAlive(parentPid) && !host.process.isAlive(childPid), 8000, "process tree gone");
  }, 20_000);

  it("a timeout terminates the process tree and ends Timed Out, not Cancelled", async () => {
    const f = createEngineFixture();
    const { id } = f.engine.trigger(f.nodeAction("slow", PARENT_WITH_CHILD, { timeoutMs: 1500 }).id);

    await waitFor(() => childPidOf(f, id) !== null);
    const childPid = childPidOf(f, id)!;

    const finished = await f.waitForTerminal(id, 15_000);
    expect(finished.state).toBe("timed_out");
    await waitFor(() => !host.process.isAlive(childPid), 8000, "child gone after timeout");
  }, 20_000);

  it("cancelling a queued execution removes it from the queue without starting it", async () => {
    const f = createEngineFixture();
    f.config.update({ maxConcurrentExecutions: 1 });
    const running = f.engine.trigger(f.nodeAction("blocker", "setTimeout(() => {}, 800)").id);
    const queued = f.engine.trigger(f.nodeAction("waiting", "console.log('should never print')").id);

    expect(f.engine.cancel(queued.id)).toEqual({ cancelled: true });
    expect(f.executions.get(queued.id).state).toBe("cancelled");

    await f.waitForTerminal(running.id);
    expect(f.executions.getOutput(queued.id).lines).toEqual([]);
  });

  it("cancelling an already-finished execution is handled gracefully", async () => {
    const f = createEngineFixture();
    const { id } = f.engine.trigger(f.nodeAction("quick", "console.log('done')").id);
    await f.waitForTerminal(id);
    expect(f.engine.cancel(id)).toEqual({ cancelled: false, reason: "already-terminal" });
  });

  it("shutdown terminates every running process so none is left untracked", async () => {
    const f = createEngineFixture();
    const { id } = f.engine.trigger(f.nodeAction("tree", PARENT_WITH_CHILD).id);
    await waitFor(() => childPidOf(f, id) !== null);
    const parentPid = f.executions.get(id).pid!;
    const childPid = childPidOf(f, id)!;

    await f.engine.shutdown();

    await waitFor(() => !host.process.isAlive(parentPid) && !host.process.isAlive(childPid), 8000, "tree gone");
  }, 20_000);
});
