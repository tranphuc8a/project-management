import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { host } from "../../src/host/index.js";
import { TerminalProfileRepository } from "../../src/terminal-profiles/repository.js";
import { TerminalSessionRegistry } from "../../src/terminals/sessions.js";
import { ProcessService, type ManagedProcessDto } from "../../src/processes/service.js";
import { ProcessControl } from "../../src/processes/control.js";
import { registerProcessRoutes } from "../../src/processes/routes.js";
import { registerExecutionRoutes } from "../../src/executions/routes.js";
import { createEngineFixture, waitFor } from "../helpers/engine-fixture.js";

/** A node script that starts an idle child, reports its PID, and idles itself. */
const PARENT_WITH_CHILD =
  "const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });" +
  "console.log('CHILD=' + c.pid); setInterval(() => {}, 1000)";

function all(trees: ManagedProcessDto[]): ManagedProcessDto[] {
  return trees.flatMap((tree) => [tree, ...all(tree.children)]);
}

describe("Process view and control with real processes (US1)", () => {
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
  let app: FastifyInstance;
  const strays: ChildProcess[] = [];

  beforeAll(async () => {
    app = Fastify();
    registerProcessRoutes(app, processes, control);
    registerExecutionRoutes(app, f.engine, f.executions);
    await app.ready();
  });

  afterAll(async () => {
    await f.engine.shutdown();
    terminals.shutdown();
    strays.forEach((child) => child.kill());
    await app.close();
    host.process.dispose();
  });

  async function view(): Promise<ManagedProcessDto[]> {
    const response = await app.inject({ method: "GET", url: "/api/processes" });
    expect(response.statusCode).toBe(200);
    return response.json().processes;
  }

  /** Polls the view (one snapshot at a time) until it shows what the test waits for. */
  async function viewUntil(found: (trees: ManagedProcessDto[]) => boolean, what: string): Promise<ManagedProcessDto[]> {
    const deadline = Date.now() + 30_000;
    for (;;) {
      const trees = await view();
      if (found(trees)) return trees;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  async function stop(target: { pid: number; startedAt: number }, extra: Record<string, unknown> = {}) {
    return app.inject({
      method: "POST",
      url: "/api/processes/stop",
      payload: { pid: target.pid, startedAt: target.startedAt, confirm: true, ...extra },
    });
  }

  async function runningAction(name: string) {
    const action = f.nodeAction(name, PARENT_WITH_CHILD);
    const { id } = f.engine.trigger(action.id);
    await waitFor(() => f.executions.getOutput(id).lines.some((l) => l.text.startsWith("CHILD=")), 10_000, "child started");
    const childPid = Number(f.executions.getOutput(id).lines.find((l) => l.text.startsWith("CHILD="))!.text.split("=")[1]);
    return { id, rootPid: f.executions.get(id).pid!, childPid };
  }

  it("shows an action's process and the child it started, nested, with owner and live figures", async () => {
    const { id, rootPid, childPid } = await runningAction("tree");
    const tree = (await view()).find((t) => t.owner.kind === "execution" && t.owner.executionId === id)!;

    expect(tree).toMatchObject({ pid: rootPid, role: "execution-root", status: "running" });
    expect(tree.owner).toMatchObject({ actionName: "tree", projectName: "fixture-project" });
    expect(tree.children.map((c) => c.pid)).toContain(childPid);
    expect(tree.memoryBytes).toBeGreaterThan(0);
    expect(tree.commandLine).toContain("CHILD=");
    f.engine.cancel(id);
    await f.waitForTerminal(id);
  }, 60_000);

  it("stopping a child leaves the action running; killing its process ends it Cancelled with nothing left", async () => {
    const { id, rootPid, childPid } = await runningAction("stop-and-kill");
    const child = all(await view()).find((p) => p.pid === childPid)!;

    expect((await stop(child)).statusCode).toBe(200);
    await waitFor(() => !host.process.isAlive(childPid), 10_000, "child gone");
    expect(f.executions.get(id).state).toBe("running");

    const root = all(await view()).find((p) => p.pid === rootPid)!;
    expect(all([root]).map((p) => p.pid)).not.toContain(childPid);
    const killed = await stop(root, { force: true });
    // Whatever is still under it goes too — on Windows at least its console host (conhost.exe).
    expect(killed.json().terminated).toBe(all([root]).length);
    expect((await f.waitForTerminal(id)).state).toBe("cancelled");
    expect(host.process.isAlive(rootPid)).toBe(false);
  }, 60_000);

  it("refuses without confirmation, for an exited process, and for a process the portal did not start", async () => {
    const { id, rootPid } = await runningAction("refusals");
    const root = all(await view()).find((p) => p.pid === rootPid)!;

    const unconfirmed = await app.inject({
      method: "POST",
      url: "/api/processes/stop",
      payload: { pid: root.pid, startedAt: root.startedAt },
    });
    expect(unconfirmed.statusCode).toBe(428);
    // Same PID, different start time: not that process.
    expect((await stop({ pid: root.pid, startedAt: root.startedAt - 60_000 })).json()).toMatchObject({ code: "process-gone" });

    const stranger = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    strays.push(stranger);
    await waitFor(() => stranger.pid !== undefined, 5_000, "stranger started");
    const info = (await host.process.snapshot()).find((p) => p.pid === stranger.pid)!;
    const refused = await stop(info);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ code: "not-managed" });
    expect(host.process.isAlive(stranger.pid!)).toBe(true);

    expect(f.executions.get(id).state).toBe("running");
    f.engine.cancel(id);
    await f.waitForTerminal(id);
  }, 60_000);

  it("restart cancels the current run and starts a new one", async () => {
    const { id } = await runningAction("restart");
    const response = await app.inject({ method: "POST", url: `/api/executions/${id}/restart`, payload: { confirm: true } });
    expect(response.statusCode).toBe(202);
    const next = response.json().executionId as number;
    expect(next).not.toBe(id);
    expect(f.executions.get(id).state).toBe("cancelled");
    await waitFor(() => f.executions.get(next).state === "running", 10_000, "new run running");
    f.engine.cancel(next);
    await f.waitForTerminal(next);
  }, 60_000);

  it("shows a terminal's shell with what runs in it; stopping the shell ends the session", async () => {
    terminals.open("proc-test", "conn-1", { cols: 100, rows: 30 });
    const shellPid = terminals.pidOf("proc-test")!;
    const launch =
      process.platform === "win32"
        ? `& '${process.execPath}' -e "setInterval(() => {}, 1000)"\r`
        : `'${process.execPath}' -e "setInterval(() => {}, 1000)"\r`;
    terminals.input("proc-test", "conn-1", launch);

    const isInner = (p: ManagedProcessDto) => p.name.toLowerCase().startsWith("node");
    const trees = await viewUntil(
      (current) => all(current.filter((t) => t.pid === shellPid)).some(isInner),
      "the command running in the shell",
    );
    const shell = trees.find((t) => t.pid === shellPid)!;
    expect(shell).toMatchObject({ role: "terminal-shell", owner: { kind: "terminal", sessionId: "proc-test" } });
    const inner = all([shell]).find(isInner)!;

    expect((await stop(shell)).statusCode).toBe(200);
    expect(terminals.pidOf("proc-test")).toBeUndefined();
    await waitFor(() => !host.process.isAlive(inner.pid), 10_000, "command in the shell gone");
  }, 60_000);
});
