import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { host } from "../../src/host/index.js";
import { TerminalProfileRepository } from "../../src/terminal-profiles/repository.js";
import { TerminalSessionRegistry } from "../../src/terminals/sessions.js";
import { ProcessService } from "../../src/processes/service.js";
import { ProcessControl } from "../../src/processes/control.js";
import { PortService, type PortEntry } from "../../src/ports/ports.js";
import { registerPortRoutes } from "../../src/ports/routes.js";
import { registerExecutionRoutes } from "../../src/executions/routes.js";
import { createEngineFixture, waitFor } from "../helpers/engine-fixture.js";

const LISTEN = "require('net').createServer().listen(0, '127.0.0.1', function () { console.log('PORT=' + this.address().port) })";

describe("Ports with real sockets (US3)", () => {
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
  const ports = new PortService({ portHost: host.ports, processes, actions: f.actions });
  let app: FastifyInstance;
  const strays: ChildProcess[] = [];

  beforeAll(async () => {
    app = Fastify();
    registerPortRoutes(app, ports, host.ports, control);
    registerExecutionRoutes(app, f.engine, f.executions, async (actionId) =>
      ports.conflicts(f.actions.get(actionId).expectedPorts),
    );
    await app.ready();
  });

  afterAll(async () => {
    await f.engine.shutdown();
    strays.forEach((child) => child.kill());
    await app.close();
    host.process.dispose();
  });

  /** A listener the portal did not start. */
  async function strangerListening(): Promise<{ child: ChildProcess; port: number }> {
    const child = spawn(process.execPath, ["-e", LISTEN], { stdio: ["ignore", "pipe", "ignore"] });
    strays.push(child);
    let output = "";
    child.stdout!.on("data", (chunk) => (output += chunk));
    await waitFor(() => /PORT=\d+/.test(output), 10_000, "stranger listening");
    return { child, port: Number(/PORT=(\d+)/.exec(output)![1]) };
  }

  async function entryFor(port: number): Promise<PortEntry | undefined> {
    const response = await app.inject({ method: "GET", url: "/api/ports" });
    expect(response.statusCode).toBe(200);
    return (response.json().ports as PortEntry[]).find((p) => p.port === port);
  }

  it("links a port to the action and project whose process holds it, and marks others unmanaged", async () => {
    const action = f.nodeAction("serves", LISTEN);
    const { id } = f.engine.trigger(action.id);
    await waitFor(() => f.executions.getOutput(id).lines.some((l) => l.text.startsWith("PORT=")), 10_000, "listening");
    const port = Number(f.executions.getOutput(id).lines.find((l) => l.text.startsWith("PORT="))!.text.split("=")[1]);
    const stranger = await strangerListening();

    const ours = await entryFor(port);
    expect(ours?.holders).toEqual([
      expect.objectContaining({
        pid: f.executions.get(id).pid,
        managed: true,
        owner: expect.objectContaining({ kind: "execution", executionId: id, actionName: "serves", projectName: "fixture-project" }),
      }),
    ]);
    expect(ours?.url).toBe(`http://localhost:${port}`);
    expect((await entryFor(stranger.port))?.holders).toEqual([
      expect.objectContaining({ pid: stranger.child.pid, managed: false, owner: null }),
    ]);

    // Terminating through the port: a managed holder is stopped like any managed process.
    const holder = ours!.holders[0];
    const stopped = await app.inject({
      method: "POST",
      url: `/api/ports/${port}/terminate`,
      payload: { pid: holder.pid, startedAt: holder.startedAt, confirm: true },
    });
    expect(stopped.statusCode).toBe(200);
    expect((await f.waitForTerminal(id)).state).toBe("cancelled");
  }, 60_000);

  it("answers whether a port is free, and suggests free ones when it is not", async () => {
    const { port } = await strangerListening();
    const taken = (await app.inject({ method: "GET", url: `/api/ports/${port}` })).json();
    expect(taken).toMatchObject({ port, free: false });
    expect(taken.entry.holders[0].managed).toBe(false);
    expect(taken.suggestions).toHaveLength(3);
    for (const suggestion of taken.suggestions as number[]) expect(suggestion).toBeGreaterThan(port);

    const free = (await app.inject({ method: "GET", url: `/api/ports/${taken.suggestions[0]}` })).json();
    expect(free).toEqual({ port: taken.suggestions[0], free: true, entry: null, suggestions: [] });
    expect((await app.inject({ method: "GET", url: "/api/ports/70000" })).statusCode).toBe(400);
  }, 60_000);

  it("warns before starting an action whose expected port is taken, and starts it anyway on request (SC-006)", async () => {
    const { child, port } = await strangerListening();
    const action = f.nodeAction("wants-the-port", "setInterval(() => {}, 1000)", { expectedPorts: [port] });

    const refused = await app.inject({ method: "POST", url: `/api/actions/${action.id}/trigger` });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({
      code: "port-conflict",
      error: expect.stringContaining(`Port ${port} is in use`),
      conflicts: [{ port, entry: { holders: [expect.objectContaining({ pid: child.pid, managed: false })] } }],
    });
    expect(refused.json().suggestions[port]).toHaveLength(3);
    expect(f.executions.listByAction(action.id)).toEqual([]);

    const anyway = await app.inject({
      method: "POST",
      url: `/api/actions/${action.id}/trigger`,
      payload: { ignorePortConflicts: true },
    });
    expect(anyway.statusCode).toBe(202);
    const { executionId } = anyway.json();
    f.engine.cancel(executionId);
    await f.waitForTerminal(executionId);
  }, 60_000);

  it("never terminates a process the portal did not start without explicit authorization (SC-003)", async () => {
    const { child, port } = await strangerListening();
    const holder = (await entryFor(port))!.holders[0];
    const target = { pid: holder.pid, startedAt: holder.startedAt };

    const refused = await app.inject({ method: "POST", url: `/api/ports/${port}/terminate`, payload: { ...target, confirm: true } });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe("unmanaged-requires-authorization");
    expect(host.process.isAlive(child.pid!)).toBe(true);

    const wrongPort = await app.inject({
      method: "POST",
      url: `/api/ports/${port + 1}/terminate`,
      payload: { ...target, confirm: true, authorizeUnmanaged: true },
    });
    expect(wrongPort.statusCode).toBe(409);
    expect(host.process.isAlive(child.pid!)).toBe(true);

    const authorized = await app.inject({
      method: "POST",
      url: `/api/ports/${port}/terminate`,
      payload: { ...target, confirm: true, authorizeUnmanaged: true },
    });
    expect(authorized.json()).toEqual({ terminated: 1 });
    await waitFor(() => !host.process.isAlive(child.pid!), 10_000, "stranger gone");
  }, 60_000);
});
