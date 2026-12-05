import { spawn, type ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { LinuxProcessInspector } from '../../src/process/inspector';
import { ProcessTerminationError, ProcessTerminator } from '../../src/process/terminator';

const inspector = new LinuxProcessInspector();
const terminator = new ProcessTerminator({ inspector });

async function waitFor<T>(read: () => Promise<T | undefined | false>) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('ProcessTerminator', () => {
  const spawned: ChildProcess[] = [];
  afterEach(() => {
    for (const child of spawned.splice(0)) child.kill('SIGKILL');
  });

  function spawnIdle(script = 'setInterval(()=>{},1000)'): ChildProcess {
    const child = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
    spawned.push(child);
    return child;
  }

  it('terminates a verified process with SIGTERM and reports it', async () => {
    const child = spawnIdle();
    const info = await waitFor(async () => (await inspector.get(child.pid as number)) ?? undefined);
    const exited = new Promise((resolve) => child.once('exit', resolve));

    const result = await terminator.terminate({ pid: info.pid, startTicks: info.startTicks });
    await exited;
    expect(result).toMatchObject({ alreadyGone: false, signalled: [info.pid], killed: [] });
    expect(result.survivors).toEqual([]);
  });

  it('escalates to SIGKILL when SIGTERM is ignored', async () => {
    const child = spawn(
      process.execPath,
      ['-e', "process.on('SIGTERM',()=>{});console.log('ready');setInterval(()=>{},1000)"],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    spawned.push(child);
    // Wait until the handler is really installed, otherwise SIGTERM would just kill it.
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('child never became ready')), 8000);
      child.stdout?.once('data', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    const info = (await inspector.get(child.pid as number))!;
    const exited = new Promise((resolve) => child.once('exit', resolve));

    const result = await terminator.terminate(
      { pid: info.pid, startTicks: info.startTicks },
      { graceMs: 150 },
    );
    await exited;
    expect(result.killed).toEqual([info.pid]);
    expect(result.survivors).toEqual([]);
  });

  it('terminates descendants together with the target', async () => {
    const parent = spawn(
      process.execPath,
      [
        '-e',
        "const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});console.log('c='+c.pid);setInterval(()=>{},1000)",
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    spawned.push(parent);
    const childPid = await new Promise<number>((resolve) => {
      parent.stdout?.setEncoding('utf8');
      parent.stdout?.on('data', (chunk: string) => {
        const match = /c=(\d+)/.exec(chunk);
        if (match) resolve(Number(match[1]));
      });
    });
    const info = (await inspector.get(parent.pid as number))!;
    const exited = new Promise((resolve) => parent.once('exit', resolve));

    const result = await terminator.terminate({ pid: info.pid, startTicks: info.startTicks });
    await exited;
    expect(result.signalled).toEqual([childPid, info.pid]);
    await waitFor(async () => (await inspector.get(childPid)) === null || undefined);
    const after = await inspector.get(childPid);
    expect(after === null || after.state === 'Z').toBe(true);
  });

  it('does nothing for a process that is already gone', async () => {
    const child = spawnIdle();
    const info = await waitFor(async () => (await inspector.get(child.pid as number)) ?? undefined);
    child.kill('SIGKILL');
    await new Promise((resolve) => child.once('exit', resolve));
    const result = await terminator.terminate({ pid: info.pid, startTicks: info.startTicks });
    expect(result).toEqual({ alreadyGone: true, signalled: [], killed: [], survivors: [] });
  });

  it('refuses to signal a pid whose identity changed (pid reuse) and leaves it running', async () => {
    const child = spawnIdle();
    const info = await waitFor(async () => (await inspector.get(child.pid as number)) ?? undefined);

    await expect(
      terminator.terminate({ pid: info.pid, startTicks: info.startTicks + 999 }),
    ).rejects.toMatchObject({ code: 'IDENTITY_MISMATCH' });
    expect(child.exitCode).toBeNull();
    expect((await inspector.get(info.pid))?.state).not.toBe('Z');
  });

  it('never signals pid 1, the backend or the backend ancestors', async () => {
    const sent: number[] = [];
    const guarded = new ProcessTerminator({
      inspector,
      kill: (pid) => {
        sent.push(pid);
      },
    });
    for (const pid of [1, 2, process.pid, process.ppid]) {
      await expect(guarded.terminate({ pid, startTicks: 1 })).rejects.toBeInstanceOf(
        ProcessTerminationError,
      );
      await expect(guarded.terminate({ pid, startTicks: 1 })).rejects.toMatchObject({
        code: 'PROTECTED_PROCESS',
      });
    }
    expect(sent).toEqual([]);
    expect(guarded.isProtected(process.pid)).toBe(true);
    expect(guarded.isProtected(0)).toBe(true);
  });
});
