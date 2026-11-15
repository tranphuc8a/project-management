import { describe, expect, it } from "vitest";
import { createEngineFixture, FakeProcessHost, waitFor } from "../helpers/engine-fixture.js";

function setup(maxConcurrentExecutions = 4) {
  const fake = new FakeProcessHost();
  const f = createEngineFixture({ processHost: fake });
  f.config.update({ maxConcurrentExecutions });
  return { fake, ...f, state: (id: number) => f.executions.get(id).state };
}

describe("Retry (fake processes)", () => {
  it("retries a genuine failure up to retryCount, recording each attempt distinctly", async () => {
    const t = setup();
    const action = t.nodeAction("flaky", "F", { retryCount: 2 });
    t.engine.trigger(action.id);

    for (let attempt = 1; attempt <= 3; attempt++) {
      await waitFor(() => t.fake.pidRunning("F") !== undefined, 2000, `attempt ${attempt}`);
      t.fake.finish("F", 1);
    }
    await waitFor(() => t.executions.listByAction(action.id).every((e) => e.state === "failed"));
    // Give a would-be 4th attempt a chance to appear.
    await new Promise((resolve) => setTimeout(resolve, 50));

    const history = t.executions.listByAction(action.id);
    expect(history.map((e) => e.attemptNumber)).toEqual([3, 2, 1]);
    expect(history[0].retryOfExecutionId).toBe(history[1].id);
    expect(history[1].retryOfExecutionId).toBe(history[2].id);
  });

  it("never retries a cancellation", async () => {
    const t = setup();
    const action = t.nodeAction("cancelled", "C", { retryCount: 3 });
    const { id } = t.engine.trigger(action.id);
    t.engine.cancel(id);
    await waitFor(() => t.state(id) === "cancelled");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(t.executions.listByAction(action.id)).toHaveLength(1);
  });
});

describe("Pre/post-action steps (fake processes)", () => {
  it("a failing pre-action fails the parent and skips the main command", async () => {
    const t = setup();
    const pre = t.nodeAction("pre", "P");
    const main = t.nodeAction("main", "M", { preActionIds: [pre.id] });
    const { id } = t.engine.trigger(main.id);

    await waitFor(() => t.fake.pidRunning("P") !== undefined);
    t.fake.finish("P", 1);

    await waitFor(() => t.state(id) === "failed");
    expect([...t.fake.processes.values()].some((p) => p.args.includes("M"))).toBe(false);
    const child = t.executions.listByAction(pre.id)[0];
    expect(child).toMatchObject({ state: "failed", parentExecutionId: id });
    expect(t.executions.getOutput(id).lines.at(-1)?.text).toContain('Pre-action "pre" ended failed');
  });

  it("runs steps inside the parent's slot, so a limit of 1 does not deadlock", async () => {
    const t = setup(1);
    const pre = t.nodeAction("pre", "P");
    const post = t.nodeAction("post", "Q");
    const main = t.nodeAction("main", "M", { preActionIds: [pre.id], postActionIds: [post.id] });
    const { id } = t.engine.trigger(main.id);

    await waitFor(() => t.fake.pidRunning("P") !== undefined);
    t.fake.finish("P");
    await waitFor(() => t.fake.pidRunning("M") !== undefined);
    t.fake.finish("M");
    await waitFor(() => t.fake.pidRunning("Q") !== undefined);
    t.fake.finish("Q");

    await waitFor(() => t.state(id) === "succeeded");
  });

  it("a failing post-action fails the parent", async () => {
    const t = setup();
    const post = t.nodeAction("post", "Q");
    const main = t.nodeAction("main", "M", { postActionIds: [post.id] });
    const { id } = t.engine.trigger(main.id);

    await waitFor(() => t.fake.pidRunning("M") !== undefined);
    t.fake.finish("M");
    await waitFor(() => t.fake.pidRunning("Q") !== undefined);
    t.fake.finish("Q", 2);

    await waitFor(() => t.state(id) === "failed");
  });

  it("cancelling the parent cancels the step that is running", async () => {
    const t = setup();
    const pre = t.nodeAction("pre", "P");
    const main = t.nodeAction("main", "M", { preActionIds: [pre.id] });
    const { id } = t.engine.trigger(main.id);
    await waitFor(() => t.fake.pidRunning("P") !== undefined);

    t.engine.cancel(id);

    await waitFor(() => t.state(id) === "cancelled");
    expect(t.executions.listByAction(pre.id)[0].state).toBe("cancelled");
    expect([...t.fake.processes.values()].some((p) => p.args.includes("M"))).toBe(false);
  });

  it("skips a step whose action was deleted, with a warning line", async () => {
    const t = setup();
    const main = t.nodeAction("main", "M", { preActionIds: [99_999] });
    const { id } = t.engine.trigger(main.id);
    await waitFor(() => t.fake.pidRunning("M") !== undefined);
    t.fake.finish("M");
    await waitFor(() => t.state(id) === "succeeded");
    expect(t.executions.getOutput(id).lines[0].text).toContain("no longer exists — skipped");
  });
});
