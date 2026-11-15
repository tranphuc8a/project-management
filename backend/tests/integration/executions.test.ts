import path from "node:path";
import os from "node:os";
import { describe, expect, it } from "vitest";
import { createEngineFixture, waitFor } from "../helpers/engine-fixture.js";

type StateEvent = { type: "execution.state"; executionId: number; state: string };
type OutputEvent = { type: "execution.output"; executionId: number; stream: string; text: string };

function statesOf(events: unknown[], executionId: number): string[] {
  return (events as StateEvent[])
    .filter((e) => e.type === "execution.state" && e.executionId === executionId)
    .map((e) => e.state);
}

function outputOf(events: unknown[], executionId: number): OutputEvent[] {
  return (events as OutputEvent[]).filter((e) => e.type === "execution.output" && e.executionId === executionId);
}

describe("ExecutionEngine with real processes (US1)", () => {
  it("streams output while the process is still running, then succeeds (SC-001)", async () => {
    const f = createEngineFixture();
    const action = f.nodeAction(
      "progressive",
      "console.log('one'); setTimeout(() => console.log('two'), 400); setTimeout(() => console.log('three'), 800);",
    );

    const { id } = f.engine.trigger(action.id);

    await waitFor(() => outputOf(f.events, id).some((e) => e.text === "one"));
    // The first line arrived before the process finished — output is not buffered until exit.
    expect(f.executions.get(id).state).toBe("running");

    const finished = await f.waitForTerminal(id);
    expect(finished).toMatchObject({ state: "succeeded", exitCode: 0, pid: null });
    expect(outputOf(f.events, id).map((e) => e.text)).toEqual(["one", "two", "three"]);
    expect(statesOf(f.events, id)).toEqual(["pending", "starting", "running", "succeeded"]);
    expect(f.executions.getOutput(id).lines.map((l) => l.text)).toEqual(["one", "two", "three"]);
  });

  it("fails on a non-zero exit and keeps stderr distinct from stdout", async () => {
    const f = createEngineFixture();
    const action = f.nodeAction("failing", "console.log('out'); console.error('err'); process.exit(2)");

    const finished = await f.waitForTerminal(f.engine.trigger(action.id).id);

    expect(finished).toMatchObject({ state: "failed", exitCode: 2 });
    const lines = f.executions.getOutput(finished.id).lines;
    expect(lines.find((l) => l.text === "out")?.stream).toBe("stdout");
    expect(lines.find((l) => l.text === "err")?.stream).toBe("stderr");
  });

  it("treats configured success exit codes as success", async () => {
    const f = createEngineFixture();
    const action = f.nodeAction("custom-success", "process.exit(3)", { successExitCodes: [0, 3] });
    expect((await f.waitForTerminal(f.engine.trigger(action.id).id)).state).toBe("succeeded");
  });

  it("fails immediately, without ever running, when the executable does not exist", async () => {
    const f = createEngineFixture();
    const action = f.actions.create(f.project.id, {
      name: "missing",
      category: "custom",
      command: "definitely-not-a-real-command-xyz",
    });

    const finished = await f.waitForTerminal(f.engine.trigger(action.id).id);

    expect(finished.state).toBe("failed");
    expect(statesOf(f.events, finished.id)).not.toContain("running");
    expect(f.executions.getOutput(finished.id).lines[0].text).toContain("Command not found");
  });

  it("applies the action's environment overrides to the process", async () => {
    const f = createEngineFixture();
    const action = f.nodeAction("env", "console.log(process.env.PORTAL_TEST_VAR)", {
      envOverrides: { PORTAL_TEST_VAR: "from-action" },
    });
    const finished = await f.waitForTerminal(f.engine.trigger(action.id, { UNRELATED: "x" }).id);
    expect(f.executions.getOutput(finished.id).lines[0].text).toBe("from-action");
  });

  it("lets trigger-time overrides win over the action's own overrides", async () => {
    const f = createEngineFixture();
    const action = f.nodeAction("env-priority", "console.log(process.env.PORTAL_TEST_VAR)", {
      envOverrides: { PORTAL_TEST_VAR: "from-action" },
    });
    const finished = await f.waitForTerminal(f.engine.trigger(action.id, { PORTAL_TEST_VAR: "from-trigger" }).id);
    expect(f.executions.getOutput(finished.id).lines[0].text).toBe("from-trigger");
  });

  it("refuses to start when a required environment variable is missing", async () => {
    const f = createEngineFixture();
    f.environments.replaceProjectDefaultVariables(f.project.id, [
      { key: "NEEDED_TOKEN", value: "", isRequired: true, isSecret: true },
    ]);
    const action = f.nodeAction("needs-env", "console.log('should not run')");

    const finished = await f.waitForTerminal(f.engine.trigger(action.id).id);

    expect(finished.state).toBe("failed");
    expect(statesOf(f.events, finished.id)).not.toContain("running");
    expect(f.executions.getOutput(finished.id).lines[0].text).toContain("NEEDED_TOKEN");
  });

  it("refuses to start when the working directory does not exist", async () => {
    const f = createEngineFixture();
    const action = f.nodeAction("bad-cwd", "console.log('x')", {
      workingDirectory: path.join(os.tmpdir(), "portal-does-not-exist-xyz"),
    });
    const finished = await f.waitForTerminal(f.engine.trigger(action.id).id);
    expect(finished.state).toBe("failed");
    expect(f.executions.getOutput(finished.id).lines[0].text).toContain("Working directory not found");
  });

  // The real-world Windows case: npm is a .cmd shim Node refuses to spawn without a shell.
  it.skipIf(process.platform !== "win32")("runs a .cmd shim such as npm on Windows", async () => {
    const f = createEngineFixture();
    const action = f.actions.create(f.project.id, {
      name: "npm-version",
      category: "custom",
      command: "npm",
      arguments: ["--version"],
    });
    const finished = await f.waitForTerminal(f.engine.trigger(action.id).id, 30_000);
    expect(finished.state).toBe("succeeded");
    expect(f.executions.getOutput(finished.id).lines[0].text).toMatch(/^\d+\.\d+\.\d+$/);
  }, 35_000);
});
