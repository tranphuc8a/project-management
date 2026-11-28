import { spawn, type ChildProcess } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createConnection, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatIpv4,
  formatIpv6,
  LinuxPortInspector,
  parseProcNetTcp,
} from '../../src/ports/inspector';

const inspector = new LinuxPortInspector();

function listen(host: string, port = 0): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => socket.end('hello'));
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      resolve({ server, port: typeof address === 'object' && address ? address.port : 0 });
    });
  });
}

function connect(port: number, host = '127.0.0.1'): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ port, host }, () => undefined);
    let data = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => (data += chunk));
    socket.once('close', () => resolve(data));
    socket.once('error', reject);
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('LinuxPortInspector', () => {
  const servers: Server[] = [];
  const children: ChildProcess[] = [];
  const directories: string[] = [];

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      if (server.listening) await closeServer(server);
    }
    for (const child of children.splice(0)) child.kill('SIGKILL');
    for (const directory of directories.splice(0)) {
      await chmod(directory, 0o755).catch(() => undefined);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('sees a real listener on a random port together with its owning pid', async () => {
    const { server, port } = await listen('127.0.0.1');
    servers.push(server);

    const { listeners } = await inspector.listListeners();
    const found = listeners.find((listener) => listener.port === port);
    expect(found).toMatchObject({
      port,
      address: '127.0.0.1',
      family: 'tcp4',
      pid: process.pid,
    });
    expect(found?.pids).toContain(process.pid);
    expect(await inspector.inspectListeningPorts()).toContainEqual({ port, pid: process.pid });
  });

  it('attributes a listener opened by a child process to the child, not to the backend', async () => {
    const child = spawn(
      process.execPath,
      [
        '-e',
        "const s=require('node:net').createServer(c=>c.end('child'));s.listen(0,'127.0.0.1',()=>console.log('port='+s.address().port))",
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    children.push(child);
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('child never listened')), 5000);
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        const match = /port=(\d+)/.exec(chunk);
        if (match) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      });
    });

    const { listeners } = await inspector.listListeners();
    const found = listeners.find((listener) => listener.port === port);
    expect(found?.pid).toBe(child.pid);
    expect(found?.pid).not.toBe(process.pid);
    expect(await inspector.isAvailable(port)).toBe(false);
  });

  it('reports availability: false while occupied, true once the port is free again', async () => {
    const { server, port } = await listen('127.0.0.1');
    servers.push(server);
    expect(await inspector.isAvailable(port)).toBe(false);

    await closeServer(server);
    expect(await inspector.isAvailable(port)).toBe(true);
  });

  it('treats a wildcard listener as occupying the port', async () => {
    const { server, port } = await listen('0.0.0.0');
    servers.push(server);
    expect(await inspector.isAvailable(port)).toBe(false);
    const found = (await inspector.listListeners()).listeners.find((l) => l.port === port);
    expect(found?.address).toBe('0.0.0.0');
  });

  it('detects an IPv6 listener when the host supports it', async () => {
    let listening: { server: Server; port: number };
    try {
      listening = await listen('::1');
    } catch {
      return; // no IPv6 loopback in this environment
    }
    servers.push(listening.server);
    const found = (await inspector.listListeners()).listeners.find(
      (listener) => listener.port === listening.port,
    );
    expect(found).toMatchObject({ address: '::1', family: 'tcp6', pid: process.pid });
    expect(await inspector.isAvailable(listening.port)).toBe(false);
  });

  it('never stops the owner of a port: it keeps accepting connections after inspection', async () => {
    const { server, port } = await listen('127.0.0.1');
    servers.push(server);

    await inspector.listListeners();
    await inspector.isAvailable(port);
    await inspector.inspectListeningPorts();

    expect(server.listening).toBe(true);
    expect(await connect(port)).toBe('hello');
  });

  it('rejects ports outside the TCP range', async () => {
    await expect(inspector.isAvailable(0)).rejects.toThrow(RangeError);
    await expect(inspector.isAvailable(65_536)).rejects.toThrow(RangeError);
    await expect(inspector.isAvailable(1.5)).rejects.toThrow(RangeError);
  });

  describe('parsing and degraded permissions', () => {
    it('decodes /proc/net/tcp addresses and keeps only LISTEN sockets', () => {
      const header =
        '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n';
      const content =
        header +
        '   0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 12345 1 0 100 0\n' +
        '   1: 0100007F:1F91 0100007F:9999 01 00000000:00000000 00:00000000 00000000  1000        0 22222 1 0 100 0\n';
      expect(parseProcNetTcp(content, 'tcp4')).toEqual([
        { port: 8080, address: '127.0.0.1', family: 'tcp4', inode: 12345 },
      ]);
      expect(formatIpv4('0100007F')).toBe('127.0.0.1');
      expect(formatIpv6('00000000000000000000000001000000')).toBe('::1');
      expect(formatIpv6('00000000000000000000000000000000')).toBe('::');
      expect(formatIpv6('0000000000000000FFFF00000100007F')).toBe('::ffff:127.0.0.1');
      expect(formatIpv6('B80D0120000000000000000001000000')).toBe('2001:db8::1');
    });

    it('degrades to pid null when file descriptors cannot be read', async () => {
      if (process.getuid?.() === 0) return; // root can read everything
      const root = await mkdtemp(join(tmpdir(), 'dwp-fakeport-'));
      directories.push(root);
      await mkdir(join(root, 'net'), { recursive: true });
      await writeFile(
        join(root, 'net', 'tcp'),
        'header\n   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  0 0 777 1 0 100 0\n',
      );
      await mkdir(join(root, '300', 'fd'), { recursive: true });
      await chmod(join(root, '300', 'fd'), 0o000);
      await mkdir(join(root, '301', 'fd'), { recursive: true });
      await symlink('socket:[777]', join(root, '301', 'fd', '5'));

      const denied = await new LinuxPortInspector({ procRoot: root }).listListeners();
      expect(denied.unreadableProcesses).toBe(1);
      expect(denied.listeners).toEqual([
        { port: 3000, address: '127.0.0.1', family: 'tcp4', inode: 777, pid: 301, pids: [301] },
      ]);

      await rm(join(root, '301'), { recursive: true });
      const orphaned = await new LinuxPortInspector({ procRoot: root }).listListeners();
      expect(orphaned.listeners[0]).toMatchObject({ port: 3000, pid: null, pids: [] });
    });

    it('returns an empty snapshot when procfs is missing', async () => {
      const missing = new LinuxPortInspector({ procRoot: '/nonexistent-proc' });
      expect(await missing.listListeners()).toEqual({ listeners: [], unreadableProcesses: 0 });
    });
  });
});
