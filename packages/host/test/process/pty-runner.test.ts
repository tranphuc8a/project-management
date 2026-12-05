import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CompositeProcessDriver,
  createLinuxTerminalDriver,
  NodeProcessDriver,
  PtyTerminalDriver,
  ProcessInputError,
  PtyProcessDriver,
  ptyLaunchCommand,
  type ManagedProcessIdentity,
  type ProcessCommand,
  type PtyProcess,
  type PtySpawn,
  type PtySpawnOptions,
} from '../../src';

const describeLinux = process.platform === 'linux' ? describe : describe.skip;

const BASE_ENV: Record<string, string> = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: tmpdir(),
  LANG: 'C.UTF-8',
};

function pipeCommand(executable: string, args: string[]): ProcessCommand {
  return { executable, args, cwd: tmpdir(), env: BASE_ENV, useShell: false };
}

function command(executable: string, args: string[], extra: Partial<ProcessCommand> = {}) {
  return {
    executable,
    args,
    cwd: tmpdir(),
    env: BASE_ENV,
    useShell: false,
    tty: { cols: 100, rows: 25 },
    ...extra,
  } satisfies ProcessCommand;
}

async function waitFor(predicate: () => boolean | Promise<boolean>, what: string, ms = 8000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for: ${what}`);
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

describe('ptyLaunchCommand', () => {
  const env = { PATH: '/bin' };

  it('runs the executable directly without a shell', () => {
    expect(
      ptyLaunchCommand({ executable: 'node', args: ['a b', '-v'], useShell: false, env }),
    ).toEqual({
      executable: 'node',
      args: ['a b', '-v'],
    });
  });

  it('joins the command line for /bin/sh like Node shell:true does', () => {
    expect(
      ptyLaunchCommand({ executable: 'npm', args: ['run', 'dev'], useShell: true, env }, 'linux'),
    ).toEqual({ executable: '/bin/sh', args: ['-c', 'npm run dev'] });
  });

  it('uses cmd.exe /d /s /c on Windows (ComSpec when set)', () => {
    expect(
      ptyLaunchCommand({ executable: 'npm', args: ['test'], useShell: true, env }, 'win32'),
    ).toEqual({ executable: 'cmd.exe', args: ['/d', '/s', '/c', '"npm test"'] });
    expect(
      ptyLaunchCommand(
        { executable: 'a', args: [], useShell: true, env: { ComSpec: 'C:\\x\\cmd.exe' } },
        'win32',
      ).executable,
    ).toBe('C:\\x\\cmd.exe');
  });
});

describe('PtyProcessDriver with a fake pseudo-terminal', () => {
  interface FakePty extends PtyProcess {
    options: PtySpawnOptions;
    file: string;
    args: string[];
    written: string[];
    resized: Array<[number, number]>;
    emit(data: string): void;
    exit(code: number, signal?: number): void;
  }

  function fakeEnvironment() {
    const spawned: FakePty[] = [];
    const killed: Array<[number, string]> = [];
    const spawn: PtySpawn = (file, args, options) => {
      let onData: (data: string) => void = () => undefined;
      let onExit: (event: { exitCode: number; signal?: number }) => void = () => undefined;
      const fake: FakePty = {
        pid: 424242 + spawned.length,
        options,
        file,
        args,
        written: [],
        resized: [],
        onData: (listener) => {
          onData = listener;
          return { dispose: () => undefined };
        },
        onExit: (listener) => {
          onExit = listener;
          return { dispose: () => undefined };
        },
        write: (data) => void fake.written.push(data),
        resize: (cols, rows) => void fake.resized.push([cols, rows]),
        kill: () => onExit({ exitCode: 0, signal: 9 }),
        emit: (data) => onData(data),
        exit: (code, signal) => onExit({ exitCode: code, ...(signal ? { signal } : {}) }),
      };
      spawned.push(fake);
      return fake;
    };
    // Fake pids must never be signalled for real: the tree kill is replaced by the fake's own.
    const terminals = new PtyTerminalDriver({
      spawn,
      batchMs: 0,
      platform: 'linux',
      probe: async (executable) => ({ available: true, resolvedPath: executable, reason: null }),
      killTree: async (pid) => void spawned.find((fake) => fake.pid === pid)?.kill(),
    });
    const driver = new PtyProcessDriver({
      terminals,
      platform: 'linux',
      signalGroup: (pid, signal) => void killed.push([pid, signal]),
    });
    return { driver, spawned, killed, terminals };
  }

  it('starts the launch command with TERM/COLORTERM, the size and reports output as stdout', async () => {
    const { driver, spawned, terminals } = fakeEnvironment();
    const chunks: Array<[string, string | undefined]> = [];
    const identity = await driver.start(
      command('npm', ['run', 'dev'], { useShell: true }),
      (chunk, stream) => chunks.push([chunk, stream]),
    );
    const pty = spawned[0] as FakePty;
    expect(pty.file).toBe('/bin/sh');
    expect(pty.args).toEqual(['-c', 'npm run dev']);
    expect(pty.options).toMatchObject({ cols: 100, rows: 25, cwd: tmpdir() });
    expect(pty.options.env['TERM']).toBe('xterm-256color');
    expect(pty.options.env['COLORTERM']).toBe('truecolor');
    expect(identity.pid).toBe(pty.pid);
    expect(identity.commandHash).toMatch(/^[0-9a-f]{64}$/);

    pty.emit('hello\r\n');
    pty.exit(3);
    expect(chunks).toEqual([['hello\r\n', 'stdout']]);
    await expect(driver.waitForExit(identity)).resolves.toEqual({ exitCode: 3, signal: null });
    expect(await driver.inspect()).toEqual([]);
    await terminals.dispose();
  });

  it('forwards write/resize while running and refuses them afterwards', async () => {
    const { driver, spawned, terminals } = fakeEnvironment();
    const identity = await driver.start(command('cat', []));
    const pty = spawned[0] as FakePty;

    driver.write(identity, 'abc\r');
    driver.write(identity, '\x03');
    driver.resize(identity, 80, 24);
    expect(pty.written).toEqual(['abc\r', '\x03']);
    expect(pty.resized).toEqual([[80, 24]]);
    expect(() => driver.resize(identity, 0, 24)).toThrowError(ProcessInputError);

    pty.exit(0);
    await driver.waitForExit(identity);
    expect(() => driver.write(identity, 'x')).toThrowError(
      expect.objectContaining({ code: 'NOT_RUNNING' }),
    );
    expect(() => driver.resize(identity, 80, 24)).toThrowError(
      expect.objectContaining({ code: 'NOT_RUNNING' }),
    );
    await terminals.dispose();
  });

  it('stop signals the process group (SIGTERM, then SIGKILL) and waits for the exit', async () => {
    const { driver, spawned, killed, terminals } = fakeEnvironment();
    const identity = await driver.start(command('sleep', ['60']));
    await driver.stop(identity, 0);
    expect(killed).toEqual([
      [(spawned[0] as FakePty).pid, 'SIGTERM'],
      [(spawned[0] as FakePty).pid, 'SIGKILL'],
    ]);
    await expect(driver.waitForExit(identity)).resolves.toMatchObject({ signal: 'SIGKILL' });
    await terminals.dispose();
  });

  it('rejects a start without a tty size and an unknown identity', async () => {
    const { driver } = fakeEnvironment();
    await expect(driver.start(pipeCommand('sh', []))).rejects.toThrow(TypeError);
    const stranger: ManagedProcessIdentity = {
      id: 'nope',
      pid: 1,
      startedAt: 1,
      commandHash: 'x',
    };
    await expect(driver.waitForExit(stranger)).rejects.toThrow(/not managed/);
  });
});

describeLinux('PtyProcessDriver (real pseudo-terminals on Linux)', () => {
  const terminals = createLinuxTerminalDriver({ batchMs: 5 });
  const pty = new PtyProcessDriver({ terminals });
  const pipe = new NodeProcessDriver();
  const driver = new CompositeProcessDriver(pipe, pty);
  const started: ManagedProcessIdentity[] = [];

  async function run(cmd: ProcessCommand) {
    let text = '';
    const streams = new Set<string | undefined>();
    const identity = await driver.start(cmd, (chunk, stream) => {
      text += chunk;
      streams.add(stream);
    });
    started.push(identity);
    return { identity, text: () => text, streams };
  }

  afterEach(async () => {
    for (const identity of started.splice(0)) {
      await driver.stop(identity, 0).catch(() => undefined);
    }
  });

  it('gives the program a TTY of the requested size and merges stdout and stderr', async () => {
    const { identity, text, streams } = await run(
      command('sh', [
        '-c',
        'test -t 0 && test -t 1 && echo "tty-ok $(stty size) $TERM"; echo to-err 1>&2',
      ]),
    );
    const exit = await driver.waitForExit(identity);
    expect(exit).toEqual({ exitCode: 0, signal: null });
    expect(text()).toContain('tty-ok 25 100 xterm-256color');
    expect(text()).toContain('to-err');
    expect([...streams]).toEqual(['stdout']);
  });

  it('runs an action with useShell through /bin/sh -c', async () => {
    const { identity, text } = await run(
      command('echo', ['via', 'shell', '&&', 'echo', 'second'], { useShell: true }),
    );
    await driver.waitForExit(identity);
    expect(text().replace(/\r/g, '')).toBe('via shell\nsecond\n');
  });

  it('delivers keystrokes (echo included) and resize to a running program', async () => {
    const { identity, text } = await run(
      command('sh', [
        '-c',
        'printf "name? "; read name; echo "hi:$name"; trap \'echo winch:$(stty size)\' WINCH; while :; do sleep 0.2; done',
      ]),
    );
    await waitFor(() => text().includes('name? '), 'prompt');
    driver.write(identity, 'Ada\r');
    await waitFor(() => text().includes('hi:Ada'), 'answer');
    driver.resize(identity, 90, 33);
    await waitFor(() => text().includes('winch:33 90'), 'resize seen by the program');
    driver.write(identity, '\x03'); // Ctrl+C reaches the foreground job as SIGINT
    await expect(driver.waitForExit(identity)).resolves.toBeDefined();
  });

  it('stop kills the whole process tree', async () => {
    const { identity, text } = await run(command('sh', ['-c', 'sleep 300 & echo child:$!; wait']));
    await waitFor(() => /child:\d+/.test(text()), 'child pid');
    const childPid = Number(/child:(\d+)/.exec(text())?.[1]);
    expect(await isAlive(childPid)).toBe(true);

    await driver.stop(identity, 100);

    expect(await isAlive(childPid)).toBe(false);
    expect(await driver.inspect()).not.toContainEqual(identity);
    expect(() => driver.write(identity, 'x')).toThrowError(
      expect.objectContaining({ code: 'NOT_RUNNING' }),
    );
  });

  it('keeps pipe commands on the pipe driver: no stdin (NOT_INTERACTIVE) and separate streams', async () => {
    const { identity, text, streams } = await run(
      pipeCommand('sh', ['-c', 'test -t 1 && echo tty || echo no-tty; echo oops 1>&2']),
    );
    await driver.waitForExit(identity);
    expect(text()).toContain('no-tty');
    expect([...streams].sort()).toEqual(['stderr', 'stdout']);
    expect(() => driver.write(identity, 'x')).toThrowError(
      expect.objectContaining({ code: 'NOT_INTERACTIVE' }),
    );
    expect(() => driver.resize(identity, 80, 24)).toThrowError(
      expect.objectContaining({ code: 'NOT_INTERACTIVE' }),
    );
  });

  it('refuses a tty command when no pseudo-terminal driver is configured', async () => {
    await expect(
      new CompositeProcessDriver(new NodeProcessDriver()).start(command('true', [])),
    ).rejects.toThrow(/not available/);
  });
});
