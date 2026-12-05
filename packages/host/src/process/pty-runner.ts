import { createHash, randomUUID } from 'node:crypto';
import {
  ProcessInputError,
  type ManagedProcessIdentity,
  type ProcessCommand,
  type ProcessDriver,
  type ProcessExitResult,
  type ProcessOutputHandler,
} from '../host';
import { TerminalError } from '../terminal/errors';
import { assertTerminalSize, MAX_TERMINAL_INPUT_BYTES } from '../terminal/pty';
import type { TerminalDriver, TerminalSession } from '../terminal/types';
import { readProcessStartTicks } from './inspector';

interface TrackedPty {
  session: TerminalSession;
  identity: ManagedProcessIdentity;
  completion: Promise<ProcessExitResult>;
  hasExited: boolean;
}

export interface PtyProcessDriverOptions {
  /** Starts the pseudo-terminals (see `createPlatformTerminals`). */
  terminals: TerminalDriver;
  /** Platform whose command line and kill rules apply. Default `process.platform`. */
  platform?: NodeJS.Platform;
  /**
   * Signals the process group of a pseudo-terminal leader (POSIX only). Replaced by tests that use
   * a fake terminal, so no real pid is ever signalled.
   */
  signalGroup?: (pid: number, signal: NodeJS.Signals) => void;
}

function sameIdentity(left: ManagedProcessIdentity, right: ManagedProcessIdentity): boolean {
  return (
    left.id === right.id &&
    left.pid === right.pid &&
    left.startedAt === right.startedAt &&
    left.commandHash === right.commandHash
  );
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function defaultSignalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code !== 'ESRCH') throw error;
  }
}

/**
 * What the program is started as. With `useShell` the command line is joined the way Node's
 * `shell: true` does (`/bin/sh -c "<cmd> <args>"`, `cmd.exe /d /s /c "<cmd> <args>"`), so a pipe
 * and a pseudo-terminal run of the same action execute the same text.
 */
export function ptyLaunchCommand(
  command: Pick<ProcessCommand, 'executable' | 'args' | 'useShell' | 'env'>,
  platform: NodeJS.Platform = process.platform,
): { executable: string; args: string[] } {
  if (!command.useShell) return { executable: command.executable, args: [...command.args] };
  const line = [command.executable, ...command.args].join(' ');
  if (platform === 'win32') {
    const comspec = command.env['ComSpec'] ?? command.env['COMSPEC'] ?? 'cmd.exe';
    return { executable: comspec, args: ['/d', '/s', '/c', `"${line}"`] };
  }
  return { executable: '/bin/sh', args: ['-c', line] };
}

/**
 * Runs actions in a real pseudo-terminal (docs/design/14 §2.3): one merged output stream
 * (reported as `stdout`), keystrokes through `write`, `resize`. A pseudo-terminal dies with the
 * backend, so unlike pipe processes these are never re-adopted.
 */
export class PtyProcessDriver implements ProcessDriver {
  private readonly processes = new Map<string, TrackedPty>();
  private readonly terminals: TerminalDriver;
  private readonly platform: NodeJS.Platform;
  private readonly signalGroup: (pid: number, signal: NodeJS.Signals) => void;

  constructor(options: PtyProcessDriverOptions) {
    this.terminals = options.terminals;
    this.platform = options.platform ?? process.platform;
    this.signalGroup = options.signalGroup ?? defaultSignalGroup;
  }

  async start(
    command: ProcessCommand,
    onOutput?: ProcessOutputHandler,
  ): Promise<ManagedProcessIdentity> {
    if (!command.executable.trim()) {
      throw new TypeError('Process executable must not be empty.');
    }
    if (!command.cwd.trim()) {
      throw new TypeError('Process working directory must not be empty.');
    }
    if (!command.tty) {
      throw new TypeError('PtyProcessDriver needs a tty size.');
    }
    const launch = ptyLaunchCommand(command, this.platform);
    const session = await this.terminals.open({
      executable: launch.executable,
      args: launch.args,
      cwd: command.cwd,
      env: command.env,
      cols: command.tty.cols,
      rows: command.tty.rows,
    });

    // Nothing is delivered between `open` resolving and this line (same microtask chain), but a
    // chunk already retained is replayed so no output can ever be missed.
    if (session.lastSeq > 0) {
      const early = session.snapshot(0).data;
      if (early !== '') onOutput?.(early, 'stdout');
    }
    session.onData((chunk) => onOutput?.(chunk.data, 'stdout'));

    const startTicks = this.platform === 'linux' ? readProcessStartTicks(session.pid) : undefined;
    const identity: ManagedProcessIdentity = {
      id: randomUUID(),
      pid: session.pid,
      startedAt: Date.now(),
      commandHash: createHash('sha256')
        .update(
          JSON.stringify({ executable: command.executable, args: command.args, cwd: command.cwd }),
        )
        .digest('hex'),
      ...(startTicks === undefined ? {} : { startTicks }),
    };
    const tracked: TrackedPty = {
      session,
      identity,
      hasExited: session.exit !== null,
      completion: session.waitForExit().then((exit) => {
        tracked.hasExited = true;
        return { exitCode: exit.exitCode, signal: exit.signal } satisfies ProcessExitResult;
      }),
    };
    this.processes.set(identity.id, tracked);
    return identity;
  }

  async waitForExit(identity: ManagedProcessIdentity): Promise<ProcessExitResult> {
    return this.requireTracked(identity).completion;
  }

  async stop(identity: ManagedProcessIdentity, gracePeriodMs: number): Promise<void> {
    if (!Number.isFinite(gracePeriodMs) || gracePeriodMs < 0) {
      throw new RangeError('Process grace period must be a non-negative number.');
    }
    const tracked = this.requireTracked(identity);
    if (this.platform !== 'win32') {
      // Graceful first, like the pipe driver: the whole process group gets SIGTERM, then SIGKILL.
      this.signalGroup(identity.pid, 'SIGTERM');
      if (gracePeriodMs > 0 && !tracked.hasExited) {
        await Promise.race([tracked.completion, delay(gracePeriodMs)]);
      }
      this.signalGroup(identity.pid, 'SIGKILL');
    }
    // Reaches descendants outside the group too and makes sure the session is finished.
    await tracked.session.kill();
    await tracked.completion;
  }

  async inspect(): Promise<readonly ManagedProcessIdentity[]> {
    return [...this.processes.values()]
      .filter(({ hasExited }) => !hasExited)
      .map(({ identity }) => identity);
  }

  write(identity: ManagedProcessIdentity, data: string): void {
    const tracked = this.requireRunning(identity);
    if (typeof data !== 'string' || Buffer.byteLength(data, 'utf8') > MAX_TERMINAL_INPUT_BYTES) {
      throw new ProcessInputError('INVALID_INPUT', 'Input must be text of a bounded size.');
    }
    try {
      tracked.session.write(data);
    } catch (error) {
      throw this.asInputError(error);
    }
  }

  resize(identity: ManagedProcessIdentity, cols: number, rows: number): void {
    const tracked = this.requireRunning(identity);
    try {
      assertTerminalSize(cols, rows);
      tracked.session.resize(cols, rows);
    } catch (error) {
      throw this.asInputError(error);
    }
  }

  /** Kills every live pseudo-terminal and refuses further starts (backend shutdown). */
  async dispose(): Promise<void> {
    await this.terminals.dispose();
  }

  private requireTracked(identity: ManagedProcessIdentity): TrackedPty {
    const tracked = this.processes.get(identity.id);
    if (!tracked || !sameIdentity(tracked.identity, identity)) {
      throw new Error(`Process ${identity.id} is not managed by this process driver.`);
    }
    return tracked;
  }

  private requireRunning(identity: ManagedProcessIdentity): TrackedPty {
    const tracked = this.processes.get(identity.id);
    if (!tracked || !sameIdentity(tracked.identity, identity) || tracked.hasExited) {
      throw new ProcessInputError('NOT_RUNNING', 'The process has ended.');
    }
    return tracked;
  }

  private asInputError(error: unknown): ProcessInputError {
    if (error instanceof ProcessInputError) return error;
    if (error instanceof TerminalError) {
      if (error.code === 'SESSION_CLOSED')
        return new ProcessInputError('NOT_RUNNING', error.message);
      return new ProcessInputError('INVALID_INPUT', error.message);
    }
    return new ProcessInputError('INVALID_INPUT', 'The process did not accept the input.');
  }
}

/**
 * Picks the driver per command: `tty` runs go to the pseudo-terminal driver, everything else
 * keeps the pipe driver (default behaviour is unchanged). Without a pseudo-terminal driver a
 * `tty` command is refused.
 */
export class CompositeProcessDriver implements ProcessDriver {
  private readonly owner = new Map<string, ProcessDriver>();
  private readonly pipe: ProcessDriver;
  private readonly pty: ProcessDriver | undefined;

  constructor(pipe: ProcessDriver, pty?: ProcessDriver) {
    this.pipe = pipe;
    this.pty = pty;
  }

  async start(
    command: ProcessCommand,
    onOutput?: ProcessOutputHandler,
  ): Promise<ManagedProcessIdentity> {
    let driver = this.pipe;
    if (command.tty) {
      if (!this.pty) throw new Error('Pseudo-terminal runs are not available on this backend.');
      driver = this.pty;
    }
    const identity = await driver.start(command, onOutput);
    this.owner.set(identity.id, driver);
    return identity;
  }

  waitForExit(identity: ManagedProcessIdentity): Promise<ProcessExitResult> {
    return this.require(identity).waitForExit(identity);
  }

  stop(identity: ManagedProcessIdentity, gracePeriodMs: number): Promise<void> {
    return this.require(identity).stop(identity, gracePeriodMs);
  }

  async inspect(): Promise<readonly ManagedProcessIdentity[]> {
    const drivers = this.pty ? [this.pipe, this.pty] : [this.pipe];
    return (await Promise.all(drivers.map((driver) => driver.inspect()))).flat();
  }

  write(identity: ManagedProcessIdentity, data: string): void {
    const driver = this.require(identity);
    if (!driver.write) throw new ProcessInputError('NOT_INTERACTIVE', 'The process has no stdin.');
    driver.write(identity, data);
  }

  resize(identity: ManagedProcessIdentity, cols: number, rows: number): void {
    const driver = this.require(identity);
    if (!driver.resize) {
      throw new ProcessInputError('NOT_INTERACTIVE', 'The process has no terminal.');
    }
    driver.resize(identity, cols, rows);
  }

  private require(identity: ManagedProcessIdentity): ProcessDriver {
    const driver = this.owner.get(identity.id);
    if (!driver) throw new Error(`Process ${identity.id} is not managed by this process driver.`);
    return driver;
  }
}
