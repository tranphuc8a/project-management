import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { registerExecutionRoutes } from "../../src/executions/routes.js";
import { createEngineFixture, waitFor } from "../helpers/engine-fixture.js";

const SLEEP = (ms: number, label: string) =>
  `console.log('${label}-start'); setTimeout(() => console.log('${label}-end'), ${ms});`;

describe("Concurrency with real processes (US2)", () => {
  it("runs two executions at once with no output cross-contamination (SC-002)", async () => {
    const f = createEngineFixture();
    const a = f.engine.trigger(f.nodeAction("a", SLEEP(600, "alpha")).id);
    const b = f.engine.trigger(f.nodeAction("b", SLEEP(600, "beta")).id);

    await waitFor(() => f.executions.get(a.id).state === "running" && f.executions.get(b.id).state === "running");
    await Promise.all([f.waitForTerminal(a.id), f.waitForTerminal(b.id)]);

    expect(f.executions.getOutput(a.id).lines.map((l) => l.text)).toEqual(["alpha-start", "alpha-end"]);
    expect(f.executions.getOutput(b.id).lines.map((l) => l.text)).toEqual(["beta-start", "beta-end"]);
  });

  it("with a limit of 1, the second execution stays queued until the first ends", async () => {
    const f = createEngineFixture();
    f.config.update({ maxConcurrentExecutions: 1 });
    const first = f.engine.trigger(f.nodeAction("first", SLEEP(500, "first")).id);
    const second = f.engine.trigger(f.nodeAction("second", SLEEP(10, "second")).id);

    expect(f.executions.get(second.id).state).toBe("queued");
    await f.waitForTerminal(first.id);
    const finishedSecond = await f.waitForTerminal(second.id);

    expect(finishedSecond.state).toBe("succeeded");
    expect(finishedSecond.startedAt! >= f.executions.get(first.id).endedAt!).toBe(true);
  });

  it("answers a duplicate trigger over HTTP with 409 and the conflicting execution id", async () => {
    const f = createEngineFixture();
    const app = Fastify();
    registerExecutionRoutes(app, f.engine, f.executions);
    await app.ready();
    const action = f.nodeAction("slow", SLEEP(500, "slow"));

    const first = await app.inject({ method: "POST", url: `/api/actions/${action.id}/trigger` });
    const second = await app.inject({ method: "POST", url: `/api/actions/${action.id}/trigger` });

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({
      error: "slow is already running",
      conflictingExecutionId: first.json().executionId,
    });

    await f.waitForTerminal(first.json().executionId);
    await app.close();
  });
});
