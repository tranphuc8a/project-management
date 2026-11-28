import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

export interface TcpListenerProcess {
  child: ChildProcess;
  pid: number;
  port: number;
  /** True while the process has not exited. */
  alive(): boolean;
}

const LISTEN_SCRIPT = `
const net = require('node:net');
const server = net.createServer();
server.listen(0, '127.0.0.1', () => {
  console.log('PORT=' + server.address().port);
});
setInterval(() => {}, 1000);
`;

const running = new Set<ChildProcess>();

/** Spawns a real node process listening on a random loopback TCP port. */
export async function spawnTcpListener(): Promise<TcpListenerProcess> {
  const child = spawn(process.execPath, ['-e', LISTEN_SCRIPT], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  running.add(child);
  child.once('exit', () => running.delete(child));
  const port = await new Promise<number>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('Listener did not report its port.')), 10_000);
    child.once('error', reject);
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const match = /PORT=(\d+)/.exec(buffer);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
  });
  if (child.pid === undefined) throw new Error('Listener has no pid.');
  return {
    child,
    pid: child.pid,
    port,
    alive: () => child.exitCode === null && child.signalCode === null,
  };
}

/** Kills every listener process spawned by this helper (call from `afterEach`). */
export async function killTcpListeners(): Promise<void> {
  const children = [...running];
  await Promise.all(
    children.map(
      (child) =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) return resolve();
          child.once('exit', () => resolve());
          child.kill('SIGKILL');
        }),
    ),
  );
  running.clear();
}

/** A port that is free right now (another process could still take it before it is used). */
export async function pickFreePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
