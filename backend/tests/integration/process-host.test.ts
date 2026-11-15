import os from "node:os";
import { describe, expect, it } from "vitest";
import { host } from "../../src/host/index.js";

// Real processes, not mocks: `process.execPath` with `-e` runs identically on Windows and Linux.
const NODE = process.execPath;
const env = process.env as Record<string, string>;
const cwd = os.tmpdir();

async function waitFor(condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("ProcessHost (real processes)", () => {
  it("delivers stdout, stderr, and the exit code", async () => {
    const handle = host.process.spawn(
      NODE,
      ["-e", "console.log('to-stdout'); console.error('to-stderr'); process.exit(3)"],
      { cwd, env },
    );
    let stdout = "";
    let stderr = "";
    let exitCode: number | null | undefined;
    handle.onStdout((chunk) => (stdout += chunk));
    handle.onStderr((chunk) => (stderr += chunk));
    handle.onExit((code) => (exitCode = code));

    await waitFor(() => exitCode !== undefined);
    expect(stdout).toContain("to-stdout");
    expect(stderr).toContain("to-stderr");
    expect(exitCode).toBe(3);
  });

  it("passes arguments literally — shell metacharacters are not interpreted", async () => {
    const handle = host.process.spawn(
      NODE,
      ["-e", "console.log(JSON.stringify(process.argv.slice(1)))", "a & echo INJECTED", "$(whoami)"],
      { cwd, env },
    );
    let stdout = "";
    let done = false;
    handle.onStdout((chunk) => (stdout += chunk));
    handle.onExit(() => (done = true));

    await waitFor(() => done);
    expect(JSON.parse(stdout.trim())).toEqual(["a & echo INJECTED", "$(whoami)"]);
  });

  it("findExecutable resolves names on PATH and returns null for unknown commands", () => {
    expect(host.process.findExecutable(NODE, { cwd, env })).not.toBeNull();
    expect(host.process.findExecutable("node", { cwd, env })).not.toBeNull();
    expect(host.process.findExecutable("definitely-not-a-real-command-xyz", { cwd, env })).toBeNull();
  });

  it.skipIf(process.platform !== "win32")("findExecutable applies PATHEXT on Windows (npm → npm.cmd)", () => {
    expect(host.process.findExecutable("npm", { cwd, env })?.toLowerCase()).toMatch(/npm\.cmd$/);
  });

  it("reports a missing executable as a spawn error", async () => {
    const handle = host.process.spawn("definitely-not-a-real-command-xyz", [], { cwd, env });
    let spawnError: Error | undefined;
    handle.onSpawnError((error) => (spawnError = error));

    await waitFor(() => spawnError !== undefined);
    expect((spawnError as NodeJS.ErrnoException).code).toBe("ENOENT");
  });

  it("terminate kills the process and the child it spawned", async () => {
    const script = [
      "const { spawn } = require('child_process');",
      "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      "console.log('CHILD_PID=' + child.pid);",
      "setInterval(() => {}, 1000);",
    ].join("\n");
    const handle = host.process.spawn(NODE, ["-e", script], { cwd, env });
    let stdout = "";
    handle.onStdout((chunk) => (stdout += chunk));

    await waitFor(() => /CHILD_PID=\d+/.test(stdout));
    const parentPid = handle.pid!;
    const childPid = Number(/CHILD_PID=(\d+)/.exec(stdout)![1]);
    expect(host.process.isAlive(parentPid)).toBe(true);
    expect(host.process.isAlive(childPid)).toBe(true);

    await host.process.terminate(parentPid);

    await waitFor(() => !host.process.isAlive(parentPid) && !host.process.isAlive(childPid));
  }, 15_000);
});
