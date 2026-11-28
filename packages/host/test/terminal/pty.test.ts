import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createLinuxShellDetector,
  createLinuxTerminalDriver,
  PtyTerminalDriver,
  Scrollback,
  TerminalError,
  type PtyTerminalDriverOptions,
  type TerminalChunk,
  type TerminalSession,
} from '../../src';

const describeLinux = process.platform === 'linux' ? describe : describe.skip;

const BASE_ENV: Record<string, string> = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: tmpdir(),
  LANG: 'C.UTF-8',
  PS1: '',
};

function isAlive(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return !/^\d+ \(.*\) Z /.test(stat);
  } catch {
    return false;
  }
}

async function waitFor(
  condition: () => boolean,
  message: string,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Collects what a session prints so tests can wait for a pattern. */
class Recorder {
  readonly chunks: TerminalChunk[] = [];

  constructor(session: TerminalSession) {
    session.onData((chunk) => this.chunks.push(chunk));
  }

  get text(): string {
    return this.chunks.map((chunk) => chunk.data).join('');
  }

  async until(pattern: RegExp, timeoutMs = 10_000): Promise<RegExpMatchArray> {
    let match: RegExpMatchArray | null = null;
    await waitFor(
      () => (match = this.text.match(pattern)) !== null,
      String(pattern),
      timeoutMs,
    ).catch((error: unknown) => {
      throw new Error(`${String(error)}\nOutput so far: ${JSON.stringify(this.text.slice(-500))}`);
    });
    return match as unknown as RegExpMatchArray;
  }
}

describeLinux('PtyTerminalDriver (real PTYs on Linux)', () => {
  let directory: string;
  const drivers: PtyTerminalDriver[] = [];

  function driver(options: PtyTerminalDriverOptions = {}): PtyTerminalDriver {
    const created = createLinuxTerminalDriver({ batchMs: 5, ...options });
    drivers.push(created);
    return created;
  }

  async function openShell(
    terminals: PtyTerminalDriver,
    extra: { executable?: string; args?: string[]; cols?: number; rows?: number } = {},
  ): Promise<{ session: TerminalSession; output: Recorder }> {
    const session = await terminals.open({
      executable: extra.executable ?? '/bin/sh',
      args: extra.args ?? [],
      cwd: directory,
      env: BASE_ENV,
      cols: extra.cols ?? 80,
      rows: extra.rows ?? 24,
    });
    return { session, output: new Recorder(session) };
  }

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'dwp-pty-'));
  });

  afterEach(async () => {
    await Promise.all(drivers.splice(0).map((created) => created.dispose()));
    rmSync(directory, { recursive: true, force: true });
  });

  it('sends input to the shell and returns its output', async () => {
    const { session, output } = await openShell(driver());
    session.write('echo hello-$((20+22))\n');
    await output.until(/hello-42/);
    expect(session.exit).toBeNull();
    expect(session.pid).toBeGreaterThan(0);
  });

  it('starts the shell in the requested working directory with the given environment', async () => {
    const terminals = driver();
    const session = await terminals.open({
      executable: '/bin/sh',
      args: [],
      cwd: directory,
      env: { ...BASE_ENV, DWP_PROBE: 'visible' },
      cols: 80,
      rows: 24,
    });
    const output = new Recorder(session);
    session.write('pwd; echo "v=$DWP_PROBE"\n');
    await output.until(new RegExp(`^${realpathSync(directory)}\\r?$`, 'm'));
    await output.until(/^v=visible\r?$/m);
  });

  it('returns UTF-8 text and ANSI sequences intact across chunk boundaries', async () => {
    const line = '\u001b[1;31mXin chào, tiếng Việt: ươ ạ ệ ỡ đ Đ ổ 漢字 😀\u001b[0m\n';
    const content = line.repeat(6000); // ~ 400 KB, far larger than one pty read
    const file = join(directory, 'big.txt');
    writeFileSync(file, content, 'utf8');
    const { session, output } = await openShell(driver(), {
      executable: '/bin/sh',
      args: ['-c', `cat '${file}'`],
    });
    await session.waitForExit();
    const received = output.text.replace(/\r\n/g, '\n');
    expect(output.chunks.length).toBeGreaterThan(1);
    expect(received).toBe(content);
    // chunk numbers are consecutive and start at 1
    expect(output.chunks.map((chunk) => chunk.seq)).toEqual(
      output.chunks.map((_chunk, index) => index + 1),
    );
  });

  it('applies resize to the terminal the program sees', async () => {
    const { session, output } = await openShell(driver(), { cols: 80, rows: 24 });
    session.write('stty size\n');
    await output.until(/^24 80\r?$/m);
    session.resize(132, 41);
    expect([session.cols, session.rows]).toEqual([132, 41]);
    session.write('stty size\n');
    await output.until(/^41 132\r?$/m);
  });

  it('rejects invalid sizes without touching the terminal', async () => {
    const terminals = driver();
    await expect(
      terminals.open({
        executable: '/bin/sh',
        args: [],
        cwd: directory,
        env: BASE_ENV,
        cols: 0,
        rows: 24,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SIZE' });
    const { session } = await openShell(terminals);
    for (const [cols, rows] of [
      [0, 10],
      [10, 0],
      [5000, 10],
      [10, 5000],
      [1.5, 10],
      [Number.NaN, 10],
    ] as const) {
      expect(() => session.resize(cols, rows)).toThrowError(TerminalError);
    }
    expect([session.cols, session.rows]).toEqual([80, 24]);
  });

  it('Ctrl+C interrupts the foreground program and leaves the shell running', async () => {
    const { session, output } = await openShell(driver());
    session.write('echo sta""rted; sleep 60\n');
    await output.until(/^started\r?$/m);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const startedAt = Date.now();
    session.write('\x03');
    session.write('echo ali""ve-$((1+1))\n');
    await output.until(/^alive-2\r?$/m, 5_000);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(session.exit).toBeNull();
    expect(isAlive(session.pid)).toBe(true);
  });

  it('reports the exit code and a terminating signal', async () => {
    const first = await openShell(driver());
    first.session.write('exit 7\n');
    await expect(first.session.waitForExit()).resolves.toEqual({ exitCode: 7, signal: null });
    expect(first.session.exit).toEqual({ exitCode: 7, signal: null });
    expect(() => first.session.write('x')).toThrowError(/ended/);
    expect(() => first.session.resize(10, 10)).toThrowError(TerminalError);

    const second = await openShell(driver());
    second.session.write('kill -9 $$\n');
    const exit = await second.session.waitForExit();
    expect(exit.signal).toBe('SIGKILL');
  });

  it('notifies exit listeners, including ones added after the exit', async () => {
    const { session } = await openShell(driver());
    const seen: unknown[] = [];
    session.onExit((exit) => seen.push(exit));
    session.write('exit 3\n');
    await session.waitForExit();
    const late: unknown[] = [];
    session.onExit((exit) => late.push(exit));
    await waitFor(() => late.length === 1, 'late exit listener');
    expect(seen).toEqual([{ exitCode: 3, signal: null }]);
    expect(late).toEqual(seen);
  });

  it('kill stops the shell and every process it started, background jobs included', async () => {
    const { session, output } = await openShell(driver());
    session.write(
      'sleep 300 & echo CH""ILD_$!\n' +
        "sh -c 'sleep 301 & echo GRAND_$!; wait' &\n" +
        'sleep 302 & echo OTHER_$!\n',
    );
    const child = Number((await output.until(/^CHILD_(\d+)/m))[1]);
    const grand = Number((await output.until(/^GRAND_(\d+)/m))[1]);
    const other = Number((await output.until(/^OTHER_(\d+)/m))[1]);
    for (const pid of [session.pid, child, grand, other]) expect(isAlive(pid)).toBe(true);

    await session.kill();

    await waitFor(
      () => [session.pid, child, grand, other].every((pid) => !isAlive(pid)),
      'whole process tree to die',
    );
    expect(session.exit).not.toBeNull();
    await session.kill(); // idempotent
  });

  it('kill also stops a job that ignores hangup', async () => {
    const { session, output } = await openShell(driver());
    session.write('nohup sleep 303 >/dev/null 2>&1 & echo NOHUP_$!\n');
    const pid = Number((await output.until(/^NOHUP_(\d+)/m))[1]);
    expect(isAlive(pid)).toBe(true);
    await session.kill();
    await waitFor(() => !isAlive(pid), 'nohup job to die');
  });

  it('dispose (backend loss) leaves no process behind', async () => {
    const terminals = driver();
    const a = await openShell(terminals);
    const b = await openShell(terminals);
    a.session.write('sleep 304 & echo BG_$!\n');
    const background = Number((await a.output.until(/^BG_(\d+)/m))[1]);
    const pids = [a.session.pid, b.session.pid, background];
    expect(terminals.sessions()).toHaveLength(2);

    await terminals.dispose();

    await waitFor(() => pids.every((pid) => !isAlive(pid)), 'all pty processes to die');
    expect(terminals.sessions()).toHaveLength(0);
    await expect(
      terminals.open({
        executable: '/bin/sh',
        args: [],
        cwd: directory,
        env: BASE_ENV,
        cols: 80,
        rows: 24,
      }),
    ).rejects.toMatchObject({ code: 'DRIVER_DISPOSED' });
  });

  it('keeps a bounded scrollback with a truncated flag, and replays by sequence number', async () => {
    const terminals = driver({ scrollback: { maxBytes: 4096, maxLines: 40 }, batchMs: 0 });
    const { session, output } = await openShell(terminals, {
      args: ['-c', 'seq 1 5000; echo END_OF_OUTPUT'],
    });
    await session.waitForExit();
    const snapshot = session.snapshot();
    expect(snapshot.truncated).toBe(true);
    expect(snapshot.droppedBytes).toBeGreaterThan(10_000);
    expect(Buffer.byteLength(snapshot.data)).toBeLessThanOrEqual(4096);
    expect(snapshot.data.split('\n').length).toBeLessThanOrEqual(42);
    expect(snapshot.data).toContain('END_OF_OUTPUT');
    expect(snapshot.data.startsWith('\u001b')).toBe(false);
    // retained text begins at a line boundary and is a suffix of the real output
    expect(output.text.replace(/\r\n/g, '\n')).toContain(snapshot.data.replace(/\r\n/g, '\n'));
    const lastSeq = output.chunks.at(-1)?.seq ?? 0;
    expect(snapshot.lastSeq).toBe(lastSeq);

    // nothing new after the last chunk
    expect(session.snapshot(lastSeq)).toMatchObject({ data: '', truncated: false, reset: false });
    // a client that stopped at seq 1 missed dropped output
    expect(session.snapshot(1).truncated).toBe(true);
    // a client ahead of the session (for example from a previous backend) gets everything + reset
    expect(session.snapshot(lastSeq + 50)).toMatchObject({ reset: true, truncated: true });
  });

  it('replays exactly the chunks after a given sequence number when nothing was dropped', async () => {
    const terminals = driver({ batchMs: 0 });
    const { session, output } = await openShell(terminals);
    for (const word of ['alpha', 'beta', 'gamma']) {
      session.write(`echo ${word}-$((1+1))\n`);
      await output.until(new RegExp(`${word}-2`));
    }
    expect(output.chunks.length).toBeGreaterThanOrEqual(3);
    const middle = output.chunks[Math.floor(output.chunks.length / 2)]?.seq ?? 0;
    const replay = session.snapshot(middle);
    expect(replay.truncated).toBe(false);
    expect(replay.data).toBe(
      output.chunks
        .filter((chunk) => chunk.seq > middle)
        .map((chunk) => chunk.data)
        .join(''),
    );
    expect(session.snapshot().data).toBe(output.text);
    expect(session.snapshot().lastSeq).toBe(output.chunks.at(-1)?.seq);
  });

  it('refuses a working directory that is missing, not a directory, or not allowed', async () => {
    const terminals = driver({
      validateCwd: async (cwd) => {
        if (cwd.includes('forbidden')) throw new Error('outside the project');
        return cwd;
      },
    });
    const file = join(directory, 'file.txt');
    writeFileSync(file, 'x');
    mkdirSync(join(directory, 'forbidden'));
    for (const cwd of [
      join(directory, 'missing'),
      file,
      join(directory, 'forbidden'),
      '',
      'a\0b',
    ]) {
      await expect(
        terminals.open({ executable: '/bin/sh', args: [], cwd, env: BASE_ENV, cols: 80, rows: 24 }),
      ).rejects.toMatchObject({ code: 'INVALID_CWD' });
    }
    expect(terminals.sessions()).toHaveLength(0);
  });

  it('reports an unavailable shell and never substitutes another one', async () => {
    const terminals = driver();
    for (const executable of ['/nonexistent/dir/zsh', 'definitely-not-a-shell-xyz', directory]) {
      await expect(
        terminals.open({ executable, args: [], cwd: directory, env: BASE_ENV, cols: 80, rows: 24 }),
      ).rejects.toMatchObject({ code: 'SHELL_UNAVAILABLE' });
    }
    expect(terminals.sessions()).toHaveLength(0);
  });

  it('runs an interactive REPL (node) and returns evaluated results', async () => {
    const { session, output } = await openShell(driver(), {
      executable: process.execPath,
      args: [],
    });
    await output.until(/> /, 15_000);
    session.write('6*7\n');
    await output.until(/\[33m42/);
    session.write('"Việt".length\n');
    await output.until(/\[33m4.\[39m/);
    session.write('.exit\n');
    const exit = await session.waitForExit();
    expect(exit.exitCode).toBe(0);
  });

  it('rejects oversized input', async () => {
    const { session } = await openShell(driver());
    expect(() => session.write('x'.repeat(300 * 1024))).toThrowError(/larger than/);
    expect(session.exit).toBeNull();
  });
});

describeLinux('createLinuxShellDetector', () => {
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'dwp-shells-'));
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('lists available shells and marks missing ones unavailable with a reason', async () => {
    const etc = join(directory, 'shells');
    writeFileSync(
      etc,
      ['# comment', '/bin/sh', '/nonexistent/zsh', '/usr/sbin/nologin', '', directory].join('\n'),
    );
    const detector = createLinuxShellDetector({
      etcShellsPath: etc,
      env: { PATH: '/usr/bin:/bin', SHELL: '/nonexistent/fish' },
    });
    const shells = await detector.detect();
    const byExecutable = new Map(shells.map((shell) => [shell.executable, shell]));
    expect(byExecutable.get('/nonexistent/fish')).toMatchObject({
      available: false,
      reason: 'executable_not_found',
      source: 'env',
    });
    expect(byExecutable.get('/nonexistent/zsh')).toMatchObject({
      available: false,
      reason: 'executable_not_found',
    });
    expect(byExecutable.get(directory)).toMatchObject({ available: false, reason: 'not_a_file' });
    expect(shells.some((shell) => shell.name === 'nologin')).toBe(false);
    const sh = shells.find((shell) => shell.name === 'sh');
    expect(sh).toMatchObject({ available: true, reason: null });
    // the same real file is listed once even if reachable through several paths
    const realPaths = shells.filter((shell) => shell.available).map((shell) => shell.executable);
    expect(new Set(realPaths).size).toBe(realPaths.length);
  });

  it('probe checks one executable without substituting', async () => {
    const detector = createLinuxShellDetector({ env: { PATH: '/usr/bin:/bin' } });
    await expect(detector.probe('sh')).resolves.toMatchObject({ available: true });
    await expect(detector.probe('no-such-shell-xyz')).resolves.toEqual({
      available: false,
      resolvedPath: null,
      reason: 'executable_not_found',
    });
  });
});

describe('Scrollback', () => {
  it('drops the oldest chunks over the byte or line limit and flags truncation', () => {
    const scrollback = new Scrollback({ maxBytes: 2048, maxLines: 10 });
    for (let seq = 1; seq <= 30; seq += 1) scrollback.push(seq, `line ${seq}\n`);
    const snapshot = scrollback.snapshot();
    expect(snapshot.truncated).toBe(true);
    expect(snapshot.data.split('\n').filter(Boolean)).toHaveLength(10);
    expect(snapshot.data.endsWith('line 30\n')).toBe(true);
    expect(scrollback.retainedLines).toBeLessThanOrEqual(10);
    expect(scrollback.snapshot(25)).toMatchObject({
      data: 'line 26\nline 27\nline 28\nline 29\nline 30\n',
      truncated: false,
    });
  });

  it('keeps the newest part of a single batch larger than the budget', () => {
    const scrollback = new Scrollback({ maxBytes: 1024, maxLines: 1000 });
    scrollback.push(1, `${'a'.repeat(5000)}END`);
    const snapshot = scrollback.snapshot();
    expect(Buffer.byteLength(snapshot.data)).toBeLessThanOrEqual(1024);
    expect(snapshot.data.endsWith('END')).toBe(true);
    expect(snapshot.truncated).toBe(true);
  });
});
