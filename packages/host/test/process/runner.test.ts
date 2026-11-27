import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeProcessDriver } from '../../src/process/runner';
import type { ManagedProcessIdentity, ProcessCommand } from '../../src/host';

function nodeCommand(script: string): ProcessCommand {
  return {
    executable: process.execPath,
    args: ['-e', script],
    cwd: process.cwd(),
    env: { ...process.env } as Record<string, string>,
    useShell: false,
  };
}

async function isAlive(pid: number): Promise<boolean> {
  try {
    const stat = await readFile(`/proc/${pid}/stat`, 'utf8');
    const state = stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3);
    return state !== 'Z' && state !== 'X';
  } catch {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('waitFor timed out');
}

describe('NodeProcessDriver', () => {
  const driver = new NodeProcessDriver();
  const started: ManagedProcessIdentity[] = [];
  const strayPids: number[] = [];

  afterEach(async () => {
    for (const identity of started.splice(0)) {
      await driver.stop(identity, 0).catch(() => undefined);
    }
    for (const pid of strayPids.splice(0)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  });

  it('routes stdout and stderr to their own named channels', async () => {
    const chunks: Array<{ chunk: string; stream: string }> = [];
    const identity = await driver.start(
      nodeCommand("process.stdout.write('out-1');process.stderr.write('err-1');"),
      (chunk, stream) => chunks.push({ chunk, stream: stream ?? 'unknown' }),
    );
    started.push(identity);
    const result = await driver.waitForExit(identity);
    expect(result.exitCode).toBe(0);
    const joined = (stream: string) =>
      chunks
        .filter((entry) => entry.stream === stream)
        .map((entry) => entry.chunk)
        .join('');
    expect(joined('stdout')).toBe('out-1');
    expect(joined('stderr')).toBe('err-1');
  });

  it('still accepts a legacy single-argument output handler', async () => {
    const seen: string[] = [];
    const identity = await driver.start(nodeCommand("process.stdout.write('legacy')"), (chunk) => {
      seen.push(chunk);
    });
    started.push(identity);
    await driver.waitForExit(identity);
    expect(seen.join('')).toBe('legacy');
  });

  it('kills the whole process tree on stop', async () => {
    const grandchild = 'setInterval(()=>{},1000)';
    const parent = `
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'inherit' });
      process.stdout.write('GC:' + child.pid + '\\n');
      setInterval(() => {}, 1000);
    `;
    let output = '';
    const identity = await driver.start(nodeCommand(parent), (chunk, stream) => {
      if (stream === 'stdout') output += chunk;
    });
    started.push(identity);
    await waitFor(() => /GC:\d+\n/.test(output));
    const grandchildPid = Number(/GC:(\d+)/.exec(output)?.[1]);
    strayPids.push(grandchildPid);
    expect(await isAlive(grandchildPid)).toBe(true);

    await driver.stop(identity, 100);

    await waitFor(async () => !(await isAlive(grandchildPid)));
    expect(await isAlive(identity.pid)).toBe(false);
  });

  it('returns the natural exit code of a finished process', async () => {
    const identity = await driver.start(nodeCommand('process.exit(7)'));
    started.push(identity);
    await expect(driver.waitForExit(identity)).resolves.toEqual({ exitCode: 7, signal: null });
  });

  it('rejects an empty executable', async () => {
    await expect(driver.start({ ...nodeCommand('0'), executable: '  ' })).rejects.toThrow(
      /executable/i,
    );
  });
});
