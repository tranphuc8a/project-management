import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { host } from "../../src/host/index.js";
import { waitFor } from "../helpers/engine-fixture.js";

describe("PortHost (real sockets)", () => {
  const children: ChildProcess[] = [];
  afterAll(() => children.forEach((child) => child.kill()));

  /** A separate process listening on an OS-assigned port, which it reports on stdout. */
  async function listener(host: string): Promise<{ child: ChildProcess; port: number }> {
    const script = `const s = require('net').createServer().listen(0, '${host}', () => console.log('PORT=' + s.address().port))`;
    const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "ignore"] });
    children.push(child);
    let output = "";
    child.stdout!.on("data", (chunk) => (output += chunk));
    await waitFor(() => /PORT=\d+/.test(output), 10_000, "listener started");
    return { child, port: Number(/PORT=(\d+)/.exec(output)![1]) };
  }

  it("reports a listening socket with the PID of the process that holds it", async () => {
    const { child, port } = await listener("127.0.0.1");
    const sockets = await host.ports.listListening();
    expect(sockets).toContainEqual({ protocol: "tcp", family: 4, address: "127.0.0.1", port, pid: child.pid });
  });

  it("reports IPv6 listeners too", async () => {
    const { child, port } = await listener("::1");
    const sockets = await host.ports.listListening();
    expect(sockets).toContainEqual({ protocol: "tcp", family: 6, address: "::1", port, pid: child.pid });
  });

  it("no longer reports the port once the process has exited", async () => {
    const { child, port } = await listener("127.0.0.1");
    child.kill();
    await waitFor(() => child.exitCode !== null || child.signalCode !== null, 10_000, "listener exited");
    const sockets = await host.ports.listListening();
    expect(sockets.some((s) => s.port === port && s.pid === child.pid)).toBe(false);
  });
});
