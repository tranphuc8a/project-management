import { createHash, randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import type {
  ManagedProcessIdentity,
  ProcessCommand,
  ProcessDriver,
  ProcessExitResult,
  ProcessOutputHandler,
} from '../host';
import { readProcessStartTicks } from './inspector';

interface TrackedProcess {
  child: ChildProcess;
  identity: ManagedProcessIdentity;
  completion: Promise<ProcessExitResult>;
  hasExited: boolean;
}

function isMissingProcessError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ESRCH';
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

export class NodeProcessDriver implements ProcessDriver {
  private readonly processes = new Map<string, TrackedProcess>();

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

    const child = spawn(command.executable, [...command.args], {
      cwd: command.cwd,
      env: { ...command.env },
      shell: command.useShell,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let resolveCompletion!: (result: ProcessExitResult) => void;
    const completion = new Promise<ProcessExitResult>((resolve) => {
      resolveCompletion = resolve;
    });
    let hasExited = false;
    const spawned = new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: Buffer | string) => onOutput?.(chunk.toString(), 'stdout'));
    child.stderr?.on('data', (chunk: Buffer | string) => onOutput?.(chunk.toString(), 'stderr'));
    child.once('close', (exitCode, signal) => {
      hasExited = true;
      const tracked = [...this.processes.values()].find(({ child: current }) => current === child);
      if (tracked) {
        tracked.hasExited = true;
      }
      resolveCompletion({ exitCode, signal });
    });

    await spawned;
    if (child.pid === undefined) {
      throw new Error('The operating system did not assign a process ID.');
    }

    const startTicks = process.platform === 'linux' ? readProcessStartTicks(child.pid) : undefined;
    const identity: ManagedProcessIdentity = {
      id: randomUUID(),
      pid: child.pid,
      startedAt: Date.now(),
      commandHash: createHash('sha256')
        .update(
          JSON.stringify({ executable: command.executable, args: command.args, cwd: command.cwd }),
        )
        .digest('hex'),
      ...(startTicks === undefined ? {} : { startTicks }),
    };
    this.processes.set(identity.id, { child, identity, completion, hasExited });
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
    await this.signalManagedProcess(tracked, 'SIGTERM');
    if (gracePeriodMs > 0) {
      await delay(gracePeriodMs);
    }
    await this.signalManagedProcess(tracked, 'SIGKILL', true);
    await tracked.completion;
  }

  async inspect(): Promise<readonly ManagedProcessIdentity[]> {
    return [...this.processes.values()]
      .filter(({ hasExited }) => !hasExited)
      .map(({ identity }) => identity);
  }

  private requireTracked(identity: ManagedProcessIdentity): TrackedProcess {
    const tracked = this.processes.get(identity.id);
    if (!tracked || !sameIdentity(tracked.identity, identity)) {
      throw new Error(`Process ${identity.id} is not managed by this process driver.`);
    }
    return tracked;
  }

  private async signalManagedProcess(
    tracked: TrackedProcess,
    signal: NodeJS.Signals,
    forceTree = false,
  ): Promise<void> {
    const { child, identity } = tracked;
    if (process.platform === 'win32') {
      if (forceTree) {
        await new Promise<void>((resolve, reject) => {
          const taskkill = spawn('taskkill', ['/PID', String(identity.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          });
          taskkill.once('error', reject);
          taskkill.once('close', (code) => {
            if (code === 0 || tracked.hasExited) {
              resolve();
            } else {
              reject(new Error(`taskkill failed with exit code ${code ?? 'unknown'}.`));
            }
          });
        });
        return;
      }
      if (!tracked.hasExited) {
        child.kill(signal);
      }
      return;
    }

    try {
      process.kill(-identity.pid, signal);
    } catch (error) {
      if (!isMissingProcessError(error)) {
        throw error;
      }
    }
  }
}
