import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LinuxProcessInspector,
  matchIdentity,
  readParentChain,
  readProcessStartTicks,
  type ProcessInfo,
} from '../../src/process/inspector';
import { NodeProcessDriver } from '../../src/process/runner';
import type { ManagedProcessIdentity } from '../../src/host';

const inspector = new LinuxProcessInspector();

async function waitFor<T>(read: () => Promise<T | undefined | false> | T | undefined | false) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function waitForLine(child: ChildProcess, pattern: RegExp): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('child did not print in time')), 5000);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk;
      const match = pattern.exec(buffer);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error(`child exited early: ${buffer}`));
    });
  });
}

// Spawns node -> node -> node and prints "tree <child> <grandchild>" once all three run.
const TREE_SCRIPT = `
const { spawn } = require('node:child_process');
const grandScript = "setInterval(()=>{},1000)";
const childScript = "const {spawn}=require('node:child_process');" +
  "const g=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});" +
  "process.stdout.write('g='+g.pid+'\\\\n');setInterval(()=>{},1000)";
const c = spawn(process.execPath, ['-e', childScript], { stdio: ['ignore', 'pipe', 'inherit'] });
c.stdout.setEncoding('utf8');
c.stdout.on('data', (d) => { const m = /g=(\\d+)/.exec(d); if (m) console.log('tree ' + c.pid + ' ' + m[1]); });
setInterval(()=>{},1000);
`;

describe('LinuxProcessInspector', () => {
  const children: ChildProcess[] = [];
  const directories: string[] = [];

  afterEach(async () => {
    for (const child of children.splice(0)) {
      child.kill('SIGKILL');
    }
    for (const directory of directories.splice(0)) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  function spawnIdle(): ChildProcess {
    const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)', 'marker-arg'], {
      stdio: 'ignore',
    });
    children.push(child);
    return child;
  }

  it('reads pid, ppid, start identity, command line and resource use of a live process', async () => {
    const child = spawnIdle();
    const pid = child.pid as number;
    const info = await waitFor(async () => {
      const found = await inspector.get(pid);
      // rss is 0 for a moment right after exec
      return found?.args.includes('marker-arg') && found.rssBytes > 0 ? found : undefined;
    });

    expect(info.pid).toBe(pid);
    expect(info.ppid).toBe(process.pid);
    expect(info.command).toBe(process.execPath);
    expect(info.args).toEqual(['-e', 'setInterval(()=>{},1000)', 'marker-arg']);
    expect(info.startTicks).toBeGreaterThan(0);
    expect(info.startedAt).toBeLessThanOrEqual(Date.now() + 1500);
    expect(info.startedAt).toBeGreaterThan(Date.now() - 60_000);
    expect(info.rssBytes).toBeGreaterThan(0);
    expect(info.threads).toBeGreaterThanOrEqual(1);
    expect(info.state).not.toBe('Z');
    expect(typeof info.uid).toBe('number');
    expect(info.user === undefined || info.user.length > 0).toBe(true);
    expect(readProcessStartTicks(pid)).toBe(info.startTicks);
  });

  it('returns null for a pid that does not exist and for invalid pids', async () => {
    expect(await inspector.get(0)).toBeNull();
    expect(await inspector.get(-5)).toBeNull();
    expect(await inspector.get(4_194_303)).toBeNull();
    expect(readProcessStartTicks(4_194_303)).toBeUndefined();
  });

  it('lists processes including the test runner itself', async () => {
    const all = await inspector.list();
    const self = all.find((info) => info.pid === process.pid);
    expect(self).toBeDefined();
    expect(all.length).toBeGreaterThan(3);
    expect(all.every((info) => info.pid > 0)).toBe(true);
  });

  it('walks a three-level parent/child tree', async () => {
    const root = spawn(process.execPath, ['-e', TREE_SCRIPT], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    children.push(root);
    const line = await waitForLine(root, /tree \d+ \d+/);
    const [, childPid, grandchildPid] = line.split(' ').map(Number) as [string, number, number];
    const rootPid = root.pid as number;

    const tree = await inspector.listTree(rootPid);
    expect(tree.map((info) => info.pid)).toEqual([rootPid, childPid, grandchildPid]);
    expect(tree[1]?.ppid).toBe(rootPid);
    expect(tree[2]?.ppid).toBe(childPid);
    // A subtree starts at the child.
    expect((await inspector.listTree(childPid)).map((info) => info.pid)).toEqual([
      childPid,
      grandchildPid,
    ]);
    expect(await inspector.listTree(4_194_303)).toEqual([]);

    // Cleanup of the grandchildren (they are not in `children`).
    for (const pid of [grandchildPid, childPid]) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  });

  it('verifies identity: match while alive, dead afterwards', async () => {
    const child = spawnIdle();
    const pid = child.pid as number;
    const info = await waitFor(() => inspector.get(pid));

    const alive = await inspector.verifyIdentity({ pid, startTicks: info.startTicks });
    expect(alive.status).toBe('match');

    child.kill('SIGKILL');
    await new Promise((resolve) => child.once('exit', resolve));
    const dead = await inspector.verifyIdentity({ pid, startTicks: info.startTicks });
    expect(dead.status).toBe('dead');
  });

  it('flags a live pid with a different start identity as a mismatch (pid reuse)', async () => {
    const child = spawnIdle();
    const pid = child.pid as number;
    const info = await waitFor(() => inspector.get(pid));

    const reused = await inspector.verifyIdentity({ pid, startTicks: info.startTicks - 1000 });
    expect(reused.status).toBe('mismatch');
    const wrongTime = await inspector.verifyIdentity({
      pid,
      startedAt: info.startedAt - 3_600_000,
    });
    expect(wrongTime.status).toBe('mismatch');
    const bare = await inspector.verifyIdentity({ pid });
    expect(bare.status).toBe('mismatch');
  });

  it('verifies the identity recorded by NodeProcessDriver, and rejects it after the process died', async () => {
    const driver = new NodeProcessDriver();
    const identity: ManagedProcessIdentity = await driver.start({
      executable: process.execPath,
      args: ['-e', 'setInterval(()=>{},1000)'],
      cwd: process.cwd(),
      env: { ...process.env } as Record<string, string>,
      useShell: false,
    });
    try {
      expect(identity.startTicks).toBeGreaterThan(0);
      expect((await inspector.verifyIdentity(identity)).status).toBe('match');
      // Even without the exact ticks the spawn-time stamp is within tolerance.
      const approximate = { pid: identity.pid, startedAt: identity.startedAt };
      expect((await inspector.verifyIdentity(approximate)).status).toBe('match');
    } finally {
      await driver.stop(identity, 0);
    }
    expect((await inspector.verifyIdentity(identity)).status).toBe('dead');
  });

  it('reads the backend parent chain', () => {
    const chain = readParentChain(process.pid);
    expect(chain[0]).toBe(process.ppid);
    expect(chain).toContain(1);
  });

  describe('against a fake procfs (deterministic pid reuse)', () => {
    async function fakeProc(entries: Record<number, { start: number; state?: string }>) {
      const root = await mkdtemp(join(tmpdir(), 'dwp-fakeproc-'));
      directories.push(root);
      await writeFile(join(root, 'stat'), 'cpu 1 2 3\nbtime 1700000000\n');
      for (const [pid, { start, state = 'S' }] of Object.entries(entries)) {
        await mkdir(join(root, pid), { recursive: true });
        // pid (comm with spaces) state ppid pgrp session tty tpgid flags minflt cminflt majflt cmajflt
        // utime stime cutime cstime priority nice threads itrealvalue starttime vsize rss
        await writeFile(
          join(root, pid, 'stat'),
          `${pid} (my (odd) app) ${state} 1 1 1 0 -1 0 0 0 0 0 5 7 0 0 20 0 3 0 ${start} 1000 25 0\n`,
        );
        await writeFile(join(root, pid, 'cmdline'), 'node\0server.js\0--port\x003000\0');
      }
      return new LinuxProcessInspector({ procRoot: root, clockTicksPerSecond: 100 });
    }

    it('parses odd command names and derives the start time from boot time', async () => {
      const fake = await fakeProc({ 4242: { start: 12_345 } });
      const info = (await fake.get(4242)) as ProcessInfo;
      expect(info.name).toBe('my (odd) app');
      expect(info.command).toBe('node');
      expect(info.args).toEqual(['server.js', '--port', '3000']);
      expect(info.ppid).toBe(1);
      expect(info.threads).toBe(3);
      expect(info.startTicks).toBe(12_345);
      expect(info.startedAt).toBe(1_700_000_000_000 + 123_450);
      expect(info.cpuTimeMs).toBe(120);
      expect(info.rssBytes).toBe(25 * 4096);
    });

    it('detects that a recycled pid is a different process', async () => {
      const original = (await (
        await fakeProc({ 4242: { start: 12_345 } })
      ).get(4242)) as ProcessInfo;
      const recycled = await fakeProc({ 4242: { start: 99_999 } });
      expect(
        (await recycled.verifyIdentity({ pid: 4242, startTicks: original.startTicks })).status,
      ).toBe('mismatch');
      expect((await recycled.verifyIdentity({ pid: 4242, startTicks: 99_999 })).status).toBe(
        'match',
      );
    });

    it('treats zombies as dead and honours the spawn-time tolerance window', async () => {
      const fake = await fakeProc({ 10: { start: 500, state: 'Z' }, 11: { start: 500 } });
      expect((await fake.verifyIdentity({ pid: 10, startTicks: 500 })).status).toBe('dead');
      const info = (await fake.get(11)) as ProcessInfo;
      expect(matchIdentity(info, { pid: 11, startedAt: info.startedAt + 400 }).status).toBe(
        'match',
      );
      expect(matchIdentity(info, { pid: 11, startedAt: info.startedAt + 120_000 }).status).toBe(
        'mismatch',
      );
      // Started "after" the recorded spawn time: a different, later process.
      expect(matchIdentity(info, { pid: 11, startedAt: info.startedAt - 60_000 }).status).toBe(
        'mismatch',
      );
    });
  });
});
