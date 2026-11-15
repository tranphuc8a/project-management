import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify from "fastify";
import { registerExecutionRoutes } from "../../src/executions/routes.js";
import { createEngineFixture, waitFor } from "../helpers/engine-fixture.js";

describe("History, retry, and re-run with real processes (US4)", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwp-history-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("retryCount 2 with a failing command yields three attempts", async () => {
    const f = createEngineFixture();
    const action = f.nodeAction("always-fails", "console.error('nope'); process.exit(1)", { retryCount: 2 });

    f.engine.trigger(action.id);

    await waitFor(
      () => {
        const history = f.executions.listByAction(action.id);
        return history.length === 3 && history.every((e) => e.state === "failed");
      },
      15_000,
      "three failed attempts",
    );
    expect(f.executions.listByAction(action.id).map((e) => e.attemptNumber)).toEqual([3, 2, 1]);
  });

  it("history and captured output survive a simulated restart (SC-004)", async () => {
    const dbPath = path.join(dir, "app.db");
    const firstDb = new DatabaseSync(dbPath);
    const first = createEngineFixture({ db: firstDb });
    const action = first.nodeAction("persisted", "console.log('kept across restart')");
    const finished = await first.waitForTerminal(first.engine.trigger(action.id).id);
    firstDb.close();

    const secondDb = new DatabaseSync(dbPath);
    const second = createEngineFixture({ db: secondDb });
    expect(second.executions.get(finished.id)).toMatchObject({ state: "succeeded", exitCode: 0 });
    expect(second.executions.getOutput(finished.id).lines.map((l) => l.text)).toEqual(["kept across restart"]);
    secondDb.close();
  });

  it("re-run starts a fresh execution with the action's current configuration", async () => {
    const f = createEngineFixture();
    const app = Fastify();
    registerExecutionRoutes(app, f.engine, f.executions);
    await app.ready();
    const action = f.nodeAction("versioned", "console.log('v1')");
    const original = await f.waitForTerminal(f.engine.trigger(action.id).id);

    f.actions.update(action.id, { arguments: ["-e", "console.log('v2')"] });
    const rerun = await app.inject({ method: "POST", url: `/api/executions/${original.id}/rerun` });
    expect(rerun.statusCode).toBe(202);
    const rerunFinished = await f.waitForTerminal(rerun.json().executionId);

    expect(f.executions.getOutput(rerunFinished.id).lines[0].text).toBe("v2");
    const list = await app.inject({ method: "GET", url: `/api/actions/${action.id}/executions` });
    expect(list.json().map((e: { id: number }) => e.id)).toEqual([rerunFinished.id, original.id]);
    await app.close();
  });
});
