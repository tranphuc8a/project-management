import {
  collectTree,
  readParentChain,
  type ProcessIdentityRef,
  type ProcessInfo,
  type ProcessInspector,
} from './inspector';

export type TerminationErrorCode = 'PROTECTED_PROCESS' | 'IDENTITY_MISMATCH' | 'SIGNAL_FAILED';

export class ProcessTerminationError extends Error {
  readonly code: TerminationErrorCode;
  readonly pid: number;

  constructor(code: TerminationErrorCode, pid: number, message: string) {
    super(message);
    this.name = 'ProcessTerminationError';
    this.code = code;
    this.pid = pid;
  }
}

export interface TerminateOptions {
  /** Also terminate the descendants found when the call starts. Default true. */
  includeChildren?: boolean;
  /** Time between SIGTERM and SIGKILL. Default 2000 ms. */
  graceMs?: number;
}

export interface TerminationResult {
  /** The target was already gone (or no longer the same process) when the call started. */
  alreadyGone: boolean;
  /** Pids that received SIGTERM. */
  signalled: number[];
  /** Pids that needed SIGKILL after the grace period. */
  killed: number[];
  /** Pids still alive at the end (for instance in uninterruptible sleep). */
  survivors: number[];
}

export interface ProcessTerminatorOptions {
  inspector: ProcessInspector;
  /** Additional pids that must never be signalled. The backend itself and pid 1 are always protected. */
  protectedPids?: () => readonly number[];
  /** Pid of the running backend; overridable for tests. Default `process.pid`. */
  selfPid?: number;
  procRoot?: string;
  /** Signal sender; overridable for tests. Default `process.kill`. */
  kill?: (pid: number, signal: NodeJS.Signals) => void;
}

const POLL_MS = 25;
const POST_KILL_WAIT_MS = 2_000;

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Stops a verified process (and optionally its descendants) with SIGTERM, then SIGKILL.
 * The identity of every pid is re-read immediately before each signal, so a pid recycled by
 * the kernel between listing and killing is never hit. It refuses pid 1, kernel threads, the
 * backend itself and the backend's own ancestors (killing those would take the portal down).
 */
export class ProcessTerminator {
  private readonly inspector: ProcessInspector;
  private readonly extraProtected: () => readonly number[];
  private readonly selfPid: number;
  private readonly procRoot: string | undefined;
  private readonly sendSignal: (pid: number, signal: NodeJS.Signals) => void;

  constructor(options: ProcessTerminatorOptions) {
    this.inspector = options.inspector;
    this.extraProtected = options.protectedPids ?? (() => []);
    this.selfPid = options.selfPid ?? process.pid;
    this.procRoot = options.procRoot;
    this.sendSignal = options.kill ?? ((pid, signal) => process.kill(pid, signal));
  }

  /** Pids that can never be terminated: init, kernel threads, this backend and its ancestors. */
  protectedPids(): Set<number> {
    const ancestors = readParentChain(this.selfPid, this.procRoot);
    return new Set([1, 2, this.selfPid, ...ancestors, ...this.extraProtected()]);
  }

  isProtected(pid: number): boolean {
    return !Number.isInteger(pid) || pid <= 2 || this.protectedPids().has(pid);
  }

  async terminate(
    target: ProcessIdentityRef,
    options: TerminateOptions = {},
  ): Promise<TerminationResult> {
    const { includeChildren = true, graceMs = 2_000 } = options;
    if (this.isProtected(target.pid)) {
      throw new ProcessTerminationError(
        'PROTECTED_PROCESS',
        target.pid,
        `Process ${target.pid} is protected (backend, its ancestors, init or a kernel thread) and cannot be stopped.`,
      );
    }
    const verdict = await this.inspector.verifyIdentity(target);
    if (verdict.status === 'dead') {
      return { alreadyGone: true, signalled: [], killed: [], survivors: [] };
    }
    if (verdict.status === 'mismatch') {
      throw new ProcessTerminationError(
        'IDENTITY_MISMATCH',
        target.pid,
        `Process ${target.pid} no longer matches the identity that was inspected: ${verdict.reason}.`,
      );
    }

    const protectedSet = this.protectedPids();
    const members: ProcessInfo[] = includeChildren
      ? collectTree(await this.inspector.list(), target.pid)
      : [verdict.process];
    // The root was verified above; use that exact snapshot for it.
    const targets = members
      .filter((info) => !protectedSet.has(info.pid))
      .map((info) => (info.pid === target.pid ? verdict.process : info));
    // Deepest descendants first, so parents cannot respawn or reparent them mid-way.
    const ordered = [...targets].reverse();

    const signalled: number[] = [];
    for (const info of ordered) {
      if (await this.signalIfSame(info, 'SIGTERM')) signalled.push(info.pid);
    }
    let remaining = await this.waitUntilGone(ordered, graceMs);

    const killed: number[] = [];
    for (const info of remaining) {
      if (await this.signalIfSame(info, 'SIGKILL')) killed.push(info.pid);
    }
    if (remaining.length > 0) {
      remaining = await this.waitUntilGone(remaining, POST_KILL_WAIT_MS);
    }
    return {
      alreadyGone: false,
      signalled,
      killed,
      survivors: remaining.map((info) => info.pid),
    };
  }

  /** Signals only when the pid still belongs to the very process that was inspected. */
  private async signalIfSame(info: ProcessInfo, signal: NodeJS.Signals): Promise<boolean> {
    const verdict = await this.inspector.verifyIdentity({
      pid: info.pid,
      startTicks: info.startTicks,
    });
    if (verdict.status !== 'match') return false;
    try {
      this.sendSignal(info.pid, signal);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ESRCH') return false;
      throw new ProcessTerminationError(
        'SIGNAL_FAILED',
        info.pid,
        `Could not send ${signal} to process ${info.pid}: ${code ?? String(error)}.`,
      );
    }
  }

  private async waitUntilGone(
    infos: readonly ProcessInfo[],
    timeoutMs: number,
  ): Promise<ProcessInfo[]> {
    const deadline = Date.now() + timeoutMs;
    let alive = [...infos];
    for (;;) {
      const checks = await Promise.all(
        alive.map(async (info) => ({
          info,
          verdict: await this.inspector.verifyIdentity({
            pid: info.pid,
            startTicks: info.startTicks,
          }),
        })),
      );
      alive = checks.filter(({ verdict }) => verdict.status === 'match').map(({ info }) => info);
      if (alive.length === 0 || Date.now() >= deadline) return alive;
      await delay(POLL_MS);
    }
  }
}
