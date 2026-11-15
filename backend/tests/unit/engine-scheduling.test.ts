import { describe, expect, it } from "vitest";
import { DuplicateInProgressError } from "../../src/executions/engine.js";
import { createEngineFixture, FakeProcessHost, waitFor } from "../helpers/engine-fixture.js";

function setup(maxConcurrentExecutions: number) {
  const fake = new FakeProcessHost();
  const f = createEngineFixture({ processHost: fake });
  f.config.update({ maxConcurrentExecutions });
  return { fake, ...f, state: (id: number) => f.executions.get(id).state };
}

describe("ExecutionEngine scheduling (fake processes)", () => {
  it("starts immediately when a slot is free — never observably queued", () => {
    const t = setup(2);
    const { id } = t.engine.trigger(t.nodeAction("a", "A").id);
    const states = t.events
      .filter((e) => e.type === "execution.state" && e.executionId === id)
      .map((e) => e.state);
    expect(states).toEqual(["pending", "starting", "running"]);
  });

  it("queues past the limit and starts queued work in FIFO order as slots free up", async () => {
    const t = setup(1);
    const a = t.engine.trigger(t.nodeAction("a", "A").id);
    const b = t.engine.trigger(t.nodeAction("b", "B").id);
    const c = t.engine.trigger(t.nodeAction("c", "C").id);

    expect([t.state(a.id), t.state(b.id), t.state(c.id)]).toEqual(["running", "queued", "queued"]);

    t.fake.finish("A");
    await waitFor(() => t.state(b.id) === "running");
    expect(t.state(c.id)).toBe("queued");

    t.fake.finish("B");
    await waitFor(() => t.state(c.id) === "running");
  });

  it("reads the concurrency limit live, so raising it lets queued work start on the next slot change", async () => {
    const t = setup(1);
    const a = t.engine.trigger(t.nodeAction("a", "A").id);
    const b = t.engine.trigger(t.nodeAction("b", "B").id);
    const c = t.engine.trigger(t.nodeAction("c", "C").id);
    t.config.update({ maxConcurrentExecutions: 3 });

    t.fake.finish("A");
    await waitFor(() => t.state(b.id) === "running" && t.state(c.id) === "running");
    expect(t.state(a.id)).toBe("succeeded");
  });

  it("runs an exclusive action alone: it waits for others, and others wait for it", async () => {
    const t = setup(4);
    const a = t.engine.trigger(t.nodeAction("a", "A").id);
    const x = t.engine.trigger(t.nodeAction("x", "X", { allowConcurrent: false }).id);
    const b = t.engine.trigger(t.nodeAction("b", "B").id);

    expect([t.state(a.id), t.state(x.id), t.state(b.id)]).toEqual(["running", "queued", "queued"]);

    t.fake.finish("A");
    await waitFor(() => t.state(x.id) === "running");
    expect(t.state(b.id)).toBe("queued");

    t.fake.finish("X");
    await waitFor(() => t.state(b.id) === "running");
  });

  it("rejects triggering an action that already has an execution in progress", () => {
    const t = setup(4);
    const action = t.nodeAction("a", "A");
    const first = t.engine.trigger(action.id);

    let error: unknown;
    try {
      t.engine.trigger(action.id);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(DuplicateInProgressError);
    expect((error as DuplicateInProgressError).conflictingExecutionId).toBe(first.id);
  });

  it("allows triggering the same action again once the previous run finished", async () => {
    const t = setup(4);
    const action = t.nodeAction("a", "A");
    const first = t.engine.trigger(action.id);
    t.fake.finish("A");
    await waitFor(() => t.state(first.id) === "succeeded");
    expect(t.engine.trigger(action.id).id).not.toBe(first.id);
  });
});
