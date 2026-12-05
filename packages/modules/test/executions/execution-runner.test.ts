import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeProcessDriver, type ProcessCommand } from '@dwp/host';
import { ExecutionRunner, type ExecutionHandle } from '../../src/executions/execution-runner';
import { LogStore, type LogEntry } from '../../src/executions/log-store';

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
    return false;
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

const TREE_SCRIPT = `
  const { spawn } = require('node:child_process');
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'inherit' });
  process.stdout.write('GC:' + child.pid + '\\n');
  setInterval(() => {}, 1000);
`;

describe('ExecutionRunner', () => {
  const directories: string[] = [];
  const handles: ExecutionHandle[] = [];
  const stores: LogStore[] = [];
  const strayPids: number[] = [];
  let runner = new ExecutionRunner(new NodeProcessDriver(), { gracePeriodMs: 100 });

  async function tempStore(): Promise<LogStore> {
    const dir = await mkdtemp(join(tmpdir(), 'dwp-exec-'));
    directories.push(dir);
    const store = new LogStore(dir);
    stores.push(store);
    return store;
  }

  afterEach(async () => {
    for (const handle of handles.splice(0)) {
      await runner.stop(handle.id).catch(() => undefined);
      await handle.completion.catch(() => undefined);
    }
    for (const pid of strayPids.splice(0)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // gone
      }
    }
    await Promise.all(stores.splice(0).map((store) => store.close().catch(() => undefined)));
    await Promise.all(
      directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
    );
    runner = new ExecutionRunner(new NodeProcessDriver(), { gracePeriodMs: 100 });
  });

  async function start(...args: Parameters<ExecutionRunner['start']>) {
    const handle = await runner.start(...args);
    handles.push(handle);
    return handle;
  }

  it('separates stdout/stderr into the log store with increasing seq and reports success', async () => {
    const logStore = await tempStore();
    const handle = await start(
      nodeCommand("console.log('xin chào'); console.error('lỗi nhẹ'); console.log('xong');"),
      { logStore },
    );
    const result = await handle.completion;
    expect(result.state).toBe('succeeded');
    expect(result.exitCode).toBe(0);
    expect(result.endedAt).toBeGreaterThanOrEqual(result.startedAt);
    expect(result.durationMs).toBe(result.endedAt - result.startedAt);

    const { entries } = await logStore.read(handle.id);
    const text = (stream: string) =>
      entries
        .filter((entry) => entry.stream === stream)
        .map((entry) => entry.text)
        .join('');
    expect(text('stdout')).toBe('xin chào\nxong\n');
    expect(text('stderr')).toBe('lỗi nhẹ\n');
    expect(entries.map((entry) => entry.seq)).toEqual(entries.map((_, index) => index + 1));
  });

  it('uses the supplied executionId and works without a log store', async () => {
    const seen: LogEntry[] = [];
    const handle = await start(nodeCommand("process.stdout.write('a')"), {
      executionId: 'exec-fixed-1',
      onEntry: (entry) => seen.push(entry),
    });
    expect(handle.id).toBe('exec-fixed-1');
    await handle.completion;
    expect(seen.map((entry) => entry.text).join('')).toBe('a');
    expect(seen[0]?.seq).toBe(1);
  });

  it('reports failed with the exit code', async () => {
    const handle = await start(nodeCommand('process.exit(3)'));
    const result = await handle.completion;
    expect(result).toMatchObject({ state: 'failed', exitCode: 3 });
  });

  it('cancels on stop, is idempotent, and resolves cancelled', async () => {
    const handle = await start(nodeCommand("console.log('up'); setInterval(()=>{},1000)"));
    await new Promise((resolve) => setTimeout(resolve, 150));
    const first = runner.stop(handle.id);
    const second = runner.stop(handle.id);
    await Promise.all([first, second]);
    const result = await handle.completion;
    expect(result.state).toBe('cancelled');
    await expect(runner.stop(handle.id)).resolves.toBe(false);
    await expect(runner.stop('does-not-exist')).resolves.toBe(false);
  });

  it('times out, kills the whole tree and reports timed_out', async () => {
    let output = '';
    const handle = await start(nodeCommand(TREE_SCRIPT), {
      timeoutMs: 700,
      onEntry: (entry) => {
        output += entry.text;
      },
    });
    await waitFor(() => /GC:\d+\n/.test(output));
    const grandchild = Number(/GC:(\d+)/.exec(output)?.[1]);
    strayPids.push(grandchild);

    const result = await handle.completion;
    expect(result.state).toBe('timed_out');
    expect(result.durationMs).toBeGreaterThanOrEqual(600);
    await waitFor(async () => !(await isAlive(grandchild)));
  });

  it('prefers cancelled when the user stops before the timeout, and ignores later timeout', async () => {
    const handle = await start(nodeCommand('setInterval(()=>{},1000)'), { timeoutMs: 400 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await runner.stop(handle.id);
    const result = await handle.completion;
    expect(result.state).toBe('cancelled');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await handle.completion).state).toBe('cancelled');
  });

  it('prefers timed_out when the timeout fires first, even if stop follows', async () => {
    const handle = await start(nodeCommand('setInterval(()=>{},1000)'), { timeoutMs: 200 });
    await new Promise((resolve) => setTimeout(resolve, 350));
    await runner.stop(handle.id).catch(() => undefined);
    expect((await handle.completion).state).toBe('timed_out');
  });

  it('batches output by interval and size, flushing the last batch before completion', async () => {
    const batches: LogEntry[][] = [];
    let completed = false;
    const batchRunner = new ExecutionRunner(new NodeProcessDriver(), {
      batchIntervalMs: 80,
      maxBatchEntries: 1000,
    });
    const script = `
      for (let i = 0; i < 5; i++) process.stdout.write('burst' + i + '\\n');
      setTimeout(() => { process.stdout.write('late\\n'); }, 400);
    `;
    const handle = await batchRunner.start(nodeCommand(script), {
      onBatch: (entries) => {
        expect(completed).toBe(false);
        batches.push([...entries]);
      },
    });
    handles.push(handle);
    await handle.completion;
    completed = true;
    const all = batches.flat();
    expect(all.map((entry) => entry.text).join('')).toBe(
      'burst0\nburst1\nburst2\nburst3\nburst4\nlate\n',
    );
    expect(batches.length).toBeGreaterThanOrEqual(2);
    expect(batches.length).toBeLessThanOrEqual(all.length);
    expect(batches.every((batch) => batch.length > 0)).toBe(true);
  });

  it('flushes a batch early once maxBatchEntries is reached', async () => {
    const sizes: number[] = [];
    const batchRunner = new ExecutionRunner(new NodeProcessDriver(), {
      batchIntervalMs: 5000,
      maxBatchEntries: 3,
    });
    const script = `
      let i = 0;
      const t = setInterval(() => { process.stdout.write('m' + (i++) + '\\n'); if (i === 7) { clearInterval(t); } }, 15);
    `;
    const handle = await batchRunner.start(nodeCommand(script), {
      onBatch: (entries) => sizes.push(entries.length),
    });
    handles.push(handle);
    await handle.completion;
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(7);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(3);
    expect(sizes.length).toBeGreaterThanOrEqual(3);
  });

  it('keeps Vietnamese UTF-8 text intact end to end', async () => {
    const logStore = await tempStore();
    const handle = await start(nodeCommand("process.stdout.write('Tiếng Việt: ắ ằ ẳ ẵ ặ – ✓')"), {
      logStore,
    });
    await handle.completion;
    const { entries } = await logStore.read(handle.id);
    expect(entries.map((entry) => entry.text).join('')).toBe('Tiếng Việt: ắ ằ ẳ ẵ ặ – ✓');
  });

  it('rejects an invalid timeout', async () => {
    await expect(runner.start(nodeCommand('0'), { timeoutMs: 0 })).rejects.toThrow(RangeError);
  });
});
