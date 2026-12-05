import { randomUUID } from 'node:crypto';
import { constants as osConstants } from 'node:os';
import { stat } from 'node:fs/promises';
import { TerminalError } from './errors';
import { probeExecutable } from './executable';
import { Scrollback, type ScrollbackLimits } from './scrollback';
import type {
  ExecutableProbeResult,
  TerminalChunk,
  TerminalDisposable,
  TerminalDriver,
  TerminalExit,
  TerminalOpenOptions,
  TerminalSession,
  TerminalSnapshot,
} from './types';

export const MIN_TERMINAL_COLS = 1;
export const MAX_TERMINAL_COLS = 1000;
export const MIN_TERMINAL_ROWS = 1;
export const MAX_TERMINAL_ROWS = 500;
/** Largest text accepted by one `write` call. */
export const MAX_TERMINAL_INPUT_BYTES = 256 * 1024;

const DEFAULT_BATCH_MS = 10;
/** A batch this large is delivered at once instead of waiting for the batch timer. */
const MAX_BATCH_BYTES = 64 * 1024;
const KILL_WAIT_MS = 5_000;

/** The slice of a node-pty terminal this module uses (also what tests may fake). */
export interface PtyProcess {
  readonly pid: number;
  onData(listener: (data: string) => void): { dispose(): void };
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): { dispose(): void };
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

export interface PtySpawnOptions {
  name: string;
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
  encoding: 'utf8';
}

export type PtySpawn = (file: string, args: string[], options: PtySpawnOptions) => PtyProcess;

export interface PtyTerminalDriverOptions {
  /**
   * Validates the working directory before a shell starts (for example "inside the project");
   * returns the directory to use. Throw to refuse. Existence and "is a directory" are always checked.
   */
  validateCwd?: (cwd: string) => Promise<string>;
  /** Stops a shell and everything it started. Platform adapters supply the real implementation. */
  killTree?: (pid: number) => Promise<void>;
  /** Locates the executable. Default: absolute path or PATH search (no substitution). */
  probe?: (
    executable: string,
    env: Readonly<Record<string, string>>,
  ) => Promise<ExecutableProbeResult>;
  /** Replaces loading `@lydell/node-pty` (tests). */
  spawn?: PtySpawn;
  scrollback?: Partial<ScrollbackLimits>;
  /** Output arriving within this window is delivered as one chunk. Default 10 ms; 0 = no batching. */
  batchMs?: number;
  /** Platform whose process model applies to the exit-time cleanup. Default `process.platform`. */
  platform?: NodeJS.Platform;
}

function signalName(signal: number | undefined): string | null {
  if (signal === undefined || signal === 0) return null;
  for (const [name, value] of Object.entries(osConstants.signals)) {
    if (value === signal) return name;
  }
  return `SIG${signal}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits for `promise` or `ms`, whichever comes first, without leaving a timer behind. */
async function settleOrTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function assertTerminalSize(cols: unknown, rows: unknown): void {
  if (
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    (cols as number) < MIN_TERMINAL_COLS ||
    (cols as number) > MAX_TERMINAL_COLS ||
    (rows as number) < MIN_TERMINAL_ROWS ||
    (rows as number) > MAX_TERMINAL_ROWS
  ) {
    throw new TerminalError(
      'INVALID_SIZE',
      `Terminal size must be ${MIN_TERMINAL_COLS}-${MAX_TERMINAL_COLS} columns by ${MIN_TERMINAL_ROWS}-${MAX_TERMINAL_ROWS} rows.`,
    );
  }
}

interface SessionDeps {
  pty: PtyProcess;
  cols: number;
  rows: number;
  scrollback: Scrollback;
  batchMs: number;
  killTree: (pid: number) => Promise<void>;
  onClosed: (session: PtySession) => void;
}

class PtySession implements TerminalSession {
  readonly id = randomUUID();
  readonly pid: number;
  private currentCols: number;
  private currentRows: number;
  private exitResult: TerminalExit | null = null;
  private seq = 0;
  private pending = '';
  private pendingBytes = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly dataListeners = new Set<(chunk: TerminalChunk) => void>();
  private readonly exitListeners = new Set<(exit: TerminalExit) => void>();
  private readonly exited: Promise<TerminalExit>;
  private resolveExited!: (exit: TerminalExit) => void;
  private killing: Promise<void> | undefined;
  private readonly deps: SessionDeps;

  constructor(deps: SessionDeps) {
    this.deps = deps;
    this.pid = deps.pty.pid;
    this.currentCols = deps.cols;
    this.currentRows = deps.rows;
    this.exited = new Promise((resolve) => {
      this.resolveExited = resolve;
    });
    deps.pty.onData((data) => {
      this.receive(data);
    });
    deps.pty.onExit((event) => {
      this.finish({ exitCode: event.exitCode, signal: signalName(event.signal) });
    });
  }

  get cols(): number {
    return this.currentCols;
  }

  get rows(): number {
    return this.currentRows;
  }

  get lastSeq(): number {
    return this.seq;
  }

  get exit(): TerminalExit | null {
    return this.exitResult;
  }

  write(data: string): void {
    if (typeof data !== 'string') {
      throw new TerminalError('INVALID_INPUT', 'Terminal input must be text.');
    }
    if (Buffer.byteLength(data, 'utf8') > MAX_TERMINAL_INPUT_BYTES) {
      throw new TerminalError(
        'INVALID_INPUT',
        `Terminal input is larger than ${MAX_TERMINAL_INPUT_BYTES} bytes.`,
      );
    }
    this.assertRunning();
    this.deps.pty.write(data);
  }

  resize(cols: number, rows: number): void {
    assertTerminalSize(cols, rows);
    this.assertRunning();
    this.deps.pty.resize(cols, rows);
    this.currentCols = cols;
    this.currentRows = rows;
  }

  snapshot(afterSeq?: number): TerminalSnapshot {
    // Output still waiting for the batch timer belongs to the snapshot too.
    this.flush();
    return this.deps.scrollback.snapshot(afterSeq);
  }

  onData(listener: (chunk: TerminalChunk) => void): TerminalDisposable {
    this.dataListeners.add(listener);
    return { dispose: () => this.dataListeners.delete(listener) };
  }

  onExit(listener: (exit: TerminalExit) => void): TerminalDisposable {
    if (this.exitResult !== null) {
      const exit = this.exitResult;
      queueMicrotask(() => this.safely(() => listener(exit)));
      return { dispose: () => undefined };
    }
    this.exitListeners.add(listener);
    return { dispose: () => this.exitListeners.delete(listener) };
  }

  waitForExit(): Promise<TerminalExit> {
    return this.exited;
  }

  kill(): Promise<void> {
    if (this.exitResult !== null) return Promise.resolve();
    this.killing ??= this.terminate();
    return this.killing;
  }

  /** Synchronous last resort used when the backend itself is exiting. */
  killNow(platform: NodeJS.Platform): void {
    if (this.exitResult !== null) return;
    try {
      if (platform === 'win32') this.deps.pty.kill();
      else process.kill(-this.pid, 'SIGKILL');
    } catch {
      try {
        this.deps.pty.kill('SIGKILL');
      } catch {
        // already gone
      }
    }
  }

  private async terminate(): Promise<void> {
    try {
      await this.deps.killTree(this.pid);
    } catch {
      // fall through to the direct kill below
    }
    await settleOrTimeout(this.exited, KILL_WAIT_MS);
    if (this.exitResult === null) {
      try {
        this.deps.pty.kill('SIGKILL');
      } catch {
        // already gone
      }
      await settleOrTimeout(this.exited, 1_000);
    }
    if (this.exitResult === null) this.finish({ exitCode: null, signal: 'SIGKILL' });
  }

  private assertRunning(): void {
    if (this.exitResult !== null) {
      throw new TerminalError('SESSION_CLOSED', 'The terminal session has ended.');
    }
  }

  private receive(data: string): void {
    if (data === '') return;
    this.pending += data;
    this.pendingBytes += data.length;
    if (this.deps.batchMs <= 0 || this.pendingBytes >= MAX_BATCH_BYTES) {
      this.flush();
      return;
    }
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.flush();
    }, this.deps.batchMs);
  }

  private flush(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.pending === '') return;
    const chunk: TerminalChunk = { seq: (this.seq += 1), data: this.pending };
    this.pending = '';
    this.pendingBytes = 0;
    this.deps.scrollback.push(chunk.seq, chunk.data);
    for (const listener of [...this.dataListeners]) this.safely(() => listener(chunk));
  }

  private finish(exit: TerminalExit): void {
    if (this.exitResult !== null) return;
    this.flush();
    this.exitResult = exit;
    this.deps.onClosed(this);
    this.resolveExited(exit);
    for (const listener of [...this.exitListeners]) this.safely(() => listener(exit));
    this.exitListeners.clear();
    this.dataListeners.clear();
  }

  private safely(action: () => void): void {
    try {
      action();
    } catch {
      // a faulty listener must not break the terminal
    }
  }
}

async function loadPtySpawn(): Promise<PtySpawn> {
  try {
    const module = (await import('@lydell/node-pty')) as unknown as {
      spawn?: PtySpawn;
      default?: { spawn?: PtySpawn };
    };
    const spawn = module.spawn ?? module.default?.spawn;
    if (typeof spawn !== 'function') throw new Error('spawn is not exported');
    return spawn as PtySpawn;
  } catch (error) {
    throw new TerminalError(
      'PTY_UNAVAILABLE',
      `The pseudo-terminal library could not be loaded on this machine: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/**
 * Terminal driver for every platform: real pseudo-terminals through `@lydell/node-pty`
 * (forkpty on Linux, ConPTY on Windows). Platform adapters add the process-tree kill and
 * shell detection that differ per operating system.
 */
export class PtyTerminalDriver implements TerminalDriver {
  private readonly options: PtyTerminalDriverOptions;
  private readonly live = new Map<string, PtySession>();
  private spawnPromise: Promise<PtySpawn> | undefined;
  private disposed = false;
  private readonly exitHook = (): void => {
    for (const session of this.live.values()) {
      session.killNow(this.options.platform ?? process.platform);
    }
  };

  constructor(options: PtyTerminalDriverOptions = {}) {
    this.options = options;
  }

  /** Sessions whose shell is still running. */
  sessions(): readonly TerminalSession[] {
    return [...this.live.values()];
  }

  async open(options: TerminalOpenOptions): Promise<TerminalSession> {
    if (this.disposed) {
      throw new TerminalError('DRIVER_DISPOSED', 'The terminal driver has been shut down.');
    }
    assertTerminalSize(options.cols, options.rows);
    if (
      typeof options.executable !== 'string' ||
      options.executable.trim() === '' ||
      options.args.some((arg) => typeof arg !== 'string' || arg.includes('\0'))
    ) {
      throw new TerminalError(
        'INVALID_INPUT',
        'The shell executable or its arguments are invalid.',
      );
    }
    const cwd = await this.resolveCwd(options.cwd);
    const probe =
      this.options.probe ??
      ((executable: string, env: Readonly<Record<string, string>>) =>
        probeExecutable(executable, { pathEnv: env['PATH'] ?? env['Path'] }));
    const found = await probe(options.executable, options.env);
    if (!found.available || found.resolvedPath === null) {
      throw new TerminalError(
        'SHELL_UNAVAILABLE',
        `Shell "${options.executable}" is not available (${found.reason ?? 'executable_not_found'}).`,
        options.executable,
        found.reason ?? 'executable_not_found',
      );
    }
    this.spawnPromise ??= this.options.spawn ? Promise.resolve(this.options.spawn) : loadPtySpawn();
    let spawn: PtySpawn;
    try {
      spawn = await this.spawnPromise;
    } catch (error) {
      this.spawnPromise = undefined;
      throw error;
    }
    if (this.disposed) {
      throw new TerminalError('DRIVER_DISPOSED', 'The terminal driver has been shut down.');
    }
    const env: Record<string, string> = { ...options.env };
    env['TERM'] ??= 'xterm-256color';
    env['COLORTERM'] ??= 'truecolor';
    let pty: PtyProcess;
    try {
      pty = spawn(found.resolvedPath, [...options.args], {
        name: env['TERM'],
        cols: options.cols,
        rows: options.rows,
        cwd,
        env,
        encoding: 'utf8',
      });
    } catch (error) {
      throw new TerminalError(
        'SPAWN_FAILED',
        `Could not start "${options.executable}": ${
          error instanceof Error ? error.message : String(error)
        }`,
        options.executable,
      );
    }
    const session = new PtySession({
      pty,
      cols: options.cols,
      rows: options.rows,
      scrollback: new Scrollback(this.options.scrollback),
      batchMs: this.options.batchMs ?? DEFAULT_BATCH_MS,
      killTree:
        this.options.killTree ?? ((pid) => defaultKillTree(pty, pid, this.options.platform)),
      onClosed: (closed) => {
        this.live.delete(closed.id);
        if (this.live.size === 0) process.off('exit', this.exitHook);
      },
    });
    this.live.set(session.id, session);
    if (this.live.size === 1) process.on('exit', this.exitHook);
    return session;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const sessions = [...this.live.values()];
    await Promise.all(sessions.map((session) => session.kill()));
    process.off('exit', this.exitHook);
  }

  private async resolveCwd(requested: string): Promise<string> {
    if (typeof requested !== 'string' || requested === '' || requested.includes('\0')) {
      throw new TerminalError(
        'INVALID_CWD',
        'The working directory is invalid.',
        String(requested),
      );
    }
    let cwd = requested;
    if (this.options.validateCwd) {
      try {
        cwd = await this.options.validateCwd(requested);
      } catch (error) {
        if (error instanceof TerminalError) throw error;
        throw new TerminalError(
          'INVALID_CWD',
          error instanceof Error ? error.message : 'The working directory is not allowed.',
          requested,
        );
      }
    }
    try {
      if (!(await stat(cwd)).isDirectory()) {
        throw new TerminalError('INVALID_CWD', 'The working directory is not a directory.', cwd);
      }
    } catch (error) {
      if (error instanceof TerminalError) throw error;
      throw new TerminalError('INVALID_CWD', 'The working directory does not exist.', cwd);
    }
    return cwd;
  }
}

/**
 * Fallback tree kill: signals the shell's process group (a pty shell is a session leader, so its
 * pid is its group id). Platform adapters replace it with a version that also reaches jobs in
 * other groups.
 */
async function defaultKillTree(
  pty: PtyProcess,
  pid: number,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  if (platform === 'win32') {
    pty.kill();
    return;
  }
  try {
    process.kill(-pid, 'SIGHUP');
  } catch {
    // group already gone
  }
  await delay(500);
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // group already gone
  }
}
