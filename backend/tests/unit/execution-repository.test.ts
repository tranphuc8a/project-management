import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/config/migrations.js";
import { ProjectRepository } from "../../src/projects/repository.js";
import { ActionRepository } from "../../src/actions/repository.js";
import { ExecutionRepository } from "../../src/executions/repository.js";
import { reconcileInterruptedExecutions } from "../../src/executions/reconcile.js";

describe("ExecutionRepository", () => {
  let db: DatabaseSync;
  let actionId: number;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    runMigrations(db);
    const project = new ProjectRepository(db).create({ name: "p", workingDirectory: os.tmpdir() });
    actionId = new ActionRepository(db).create(project.id, { name: "a", category: "build", command: "x" }).id;
  });

  it("creates executions in the pending state", () => {
    const executions = new ExecutionRepository(db);
    const execution = executions.create({ actionId });
    expect(execution.state).toBe("pending");
    expect(execution.attemptNumber).toBe(1);
    expect(execution.queuedAt).not.toBeNull();
  });

  it("trims to exactly the cap, dropping the oldest whole lines first", () => {
    const executions = new ExecutionRepository(db, 3);
    const { id } = executions.create({ actionId });
    for (let i = 1; i <= 5; i++) executions.appendOutput(id, "stdout", `line ${i}`);

    const { lines, truncated } = executions.getOutput(id);
    expect(lines.map((l) => l.text)).toEqual(["line 3", "line 4", "line 5"]);
    expect(lines.map((l) => l.seq)).toEqual([3, 4, 5]);
    expect(truncated).toBe(true);
  });

  it("is not truncated while under the cap", () => {
    const executions = new ExecutionRepository(db, 3);
    const { id } = executions.create({ actionId });
    executions.appendOutput(id, "stdout", "only");
    expect(executions.getOutput(id)).toMatchObject({ truncated: false });
  });

  it("continues seq numbering after a fresh repository instance (simulated restart)", () => {
    const first = new ExecutionRepository(db);
    const { id } = first.create({ actionId });
    first.appendOutput(id, "stdout", "before");
    const second = new ExecutionRepository(db);
    expect(second.appendOutput(id, "stderr", "after").seq).toBe(2);
  });

  it("finds the active execution for an action and reports active projects", () => {
    const executions = new ExecutionRepository(db);
    const { id } = executions.create({ actionId });
    expect(executions.findActiveForAction(actionId)?.id).toBe(id);
    executions.update(id, { state: "succeeded" });
    expect(executions.findActiveForAction(actionId)).toBeNull();
  });
});

describe("reconcileInterruptedExecutions", () => {
  it("fails every active execution with an explanation, and leaves finished ones alone", () => {
    const db = new DatabaseSync(":memory:");
    runMigrations(db);
    const project = new ProjectRepository(db).create({ name: "p", workingDirectory: os.tmpdir() });
    const action = new ActionRepository(db).create(project.id, { name: "a", category: "build", command: "x" });
    const executions = new ExecutionRepository(db);

    const running = executions.create({ actionId: action.id });
    executions.update(running.id, { state: "running", pid: 4242 });
    const queued = executions.create({ actionId: action.id });
    executions.update(queued.id, { state: "queued" });
    const done = executions.create({ actionId: action.id });
    executions.update(done.id, { state: "succeeded" });

    expect(reconcileInterruptedExecutions(executions)).toBe(2);

    expect(executions.get(running.id)).toMatchObject({ state: "failed", pid: null });
    expect(executions.get(queued.id).state).toBe("failed");
    expect(executions.get(done.id).state).toBe("succeeded");
    expect(executions.getOutput(running.id).lines[0].text).toContain("PID 4242");
  });
});
