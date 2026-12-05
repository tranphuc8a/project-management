import type {
  ProcessDetailDto,
  ProcessDto,
  ProcessErrorCode,
  ProcessListDto,
  ProcessListQuery,
  ProcessStatusDto,
  StopProcessResultDto,
} from '@dwp/contracts';
import {
  collectTree,
  matchIdentity,
  ProcessTerminationError,
  type ProcessInfo,
  type ProcessInspector,
  type ProcessTerminator,
  type TerminationResult,
} from '@dwp/host';
import type { ManagedProcessesRepository, ManagedProcessRecord } from '@dwp/storage';
import type { ActiveProcessRef, ProcessRegistration, ProcessRegistry } from '../executions/service';

export class ProcessServiceError extends Error {
  readonly code: ProcessErrorCode;
  readonly pid: number;

  constructor(code: ProcessErrorCode, pid: number, message: string) {
    super(message);
    this.name = 'ProcessServiceError';
    this.code = code;
    this.pid = pid;
  }
}

export class ProcessNotFoundError extends ProcessServiceError {
  constructor(pid: number) {
    super('PROCESS_NOT_FOUND', pid, `No running process with pid ${pid}.`);
    this.name = 'ProcessNotFoundError';
  }
}

/** Stopping a process the portal does not manage needs `acknowledged: true`. */
export class AcknowledgementRequiredError extends ProcessServiceError {
  readonly command: string;

  constructor(pid: number, command: string) {
    super(
      'ACKNOWLEDGEMENT_REQUIRED',
      pid,
      `Process ${pid} (${command}) is not managed by the portal. Stopping it requires explicit acknowledgement.`,
    );
    this.name = 'AcknowledgementRequiredError';
    this.command = command;
  }
}

export class ProcessIdentityMismatchError extends ProcessServiceError {
  constructor(pid: number, detail: string) {
    super(
      'IDENTITY_MISMATCH',
      pid,
      `Process ${pid} is no longer the process that was inspected: ${detail}`,
    );
    this.name = 'ProcessIdentityMismatchError';
  }
}

export class ProtectedProcessError extends ProcessServiceError {
  constructor(pid: number) {
    super(
      'PROTECTED_PROCESS',
      pid,
      `Process ${pid} is protected (the portal backend, its parent chain, init or a kernel thread) and cannot be stopped.`,
    );
    this.name = 'ProtectedProcessError';
  }
}

export interface ProcessesServiceDeps {
  inspector: ProcessInspector;
  terminator: ProcessTerminator;
  registry: ManagedProcessesRepository;
  /** Executions with a live process in this backend (`ExecutionService.activeProcesses`). */
  active: () => readonly ActiveProcessRef[];
  /** Cancels an execution and its whole process tree (`ExecutionService.cancel`). */
  stopExecution: (executionId: string) => Promise<unknown>;
  now?: () => number;
  /** SIGTERM to SIGKILL grace for processes stopped by signal. Default 2000 ms. */
  stopGraceMs?: number;
  /** Lost records older than this are pruned at startup. Default 7 days. */
  lostRetentionMs?: number;
  /** How many recent lost processes `list` shows. Default 20. */
  lostLimit?: number;
}

interface Classified {
  info: ProcessInfo;
  status: Exclude<ProcessStatusDto, 'lost'>;
  executionId: string | null;
  projectId: string | null;
  actionId: string | null;
  rootPid: number | null;
  depth: number;
  /** Registry record behind an orphan root. */
  recordId: string | null;
  /** The execution of this backend that owns the root (managed roots only). */
  activeExecutionId: string | null;
}

interface Snapshot {
  all: ProcessInfo[];
  classified: Map<number, Classified>;
  newlyLost: number;
}

const DAY_MS = 86_400_000;

function isKernelThread(info: ProcessInfo): boolean {
  return info.pid === 2 || info.ppid === 2;
}

function matches(info: ProcessInfo, query: string): boolean {
  const needle = query.toLowerCase();
  return (
    String(info.pid) === needle ||
    info.name.toLowerCase().includes(needle) ||
    info.command.toLowerCase().includes(needle) ||
    info.args.some((arg) => arg.toLowerCase().includes(needle))
  );
}

/**
 * Process inventory and safe termination. A process is "managed" only when its identity
 * (pid + kernel start time) matches what the portal recorded - never because of a port, a name
 * or a working directory. Unmanaged processes are listed but stopped only with acknowledgement.
 */
export class ProcessesService implements ProcessRegistry {
  private readonly deps: ProcessesServiceDeps;
  /** Identity ids registered by this backend instance (they are never "orphans"). */
  private readonly session = new Set<string>();

  constructor(deps: ProcessesServiceDeps) {
    this.deps = deps;
  }

  // ---- ProcessRegistry (called by ExecutionService) -------------------------------------

  registerStart(registration: ProcessRegistration): void {
    const { identity } = registration;
    this.session.add(identity.id);
    this.deps.registry.register({
      id: identity.id,
      executionId: registration.executionId,
      projectId: registration.projectId,
      actionId: registration.actionId,
      attempt: registration.attempt,
      pid: identity.pid,
      startTicks: identity.startTicks ?? null,
      startedAt: identity.startedAt,
      commandHash: identity.commandHash,
      command: registration.command,
    });
  }

  registerExit(identityId: string, endedAt: number): void {
    this.session.delete(identityId);
    this.deps.registry.markExited(identityId, endedAt);
  }

  // ---- Startup ---------------------------------------------------------------------------

  /**
   * Run once at backend start, after `ExecutionService.recoverOnStartup()`. Processes recorded as
   * running by a previous backend are re-verified: identity matches -> orphan (listed, never
   * killed automatically); gone or pid reused -> lost.
   */
  async reconcileOnStartup(): Promise<{ orphans: number; lost: number }> {
    const retention = this.deps.lostRetentionMs ?? 7 * DAY_MS;
    this.deps.registry.prune(this.now() - retention);
    const snapshot = await this.snapshot();
    const orphans = [...snapshot.classified.values()].filter(
      (entry) => entry.status === 'orphan' && entry.rootPid === null,
    ).length;
    return { orphans, lost: snapshot.newlyLost };
  }

  // ---- Queries ---------------------------------------------------------------------------

  async list(options: Partial<ProcessListQuery> = {}): Promise<ProcessListDto> {
    const { scope = 'portal', query, limit = 200 } = options;
    const snapshot = await this.snapshot();
    const protectedPids = this.deps.terminator.protectedPids();
    const entries = [...snapshot.classified.values()];

    const portal = this.orderPortalTrees(entries.filter((entry) => entry.status !== 'unmanaged'));
    const others =
      scope === 'all'
        ? entries
            .filter((entry) => entry.status === 'unmanaged')
            .filter((entry) => entry.info.state !== 'Z' && entry.info.state !== 'X')
            .filter((entry) => !isKernelThread(entry.info))
            .sort((left, right) => left.info.pid - right.info.pid)
        : [];
    const visible = [...portal, ...others].filter(
      (entry) => query === undefined || query === '' || matches(entry.info, query),
    );
    const lost = this.deps.registry
      .listLost(this.deps.lostLimit ?? 20)
      .filter(
        (record) =>
          query === undefined ||
          query === '' ||
          this.recordText(record).includes(query.toLowerCase()),
      );

    const dtos = [
      ...visible.map((entry) => this.toDto(entry, protectedPids)),
      ...lost.map((record) => this.lostToDto(record)),
    ];
    return { processes: dtos.slice(0, limit), truncated: dtos.length > limit };
  }

  /** Live process by pid; falls back to the latest lost record with that pid. */
  async get(pid: number): Promise<ProcessDto | null> {
    const snapshot = await this.snapshot();
    const entry = snapshot.classified.get(pid);
    if (entry) return this.toDto(entry, this.deps.terminator.protectedPids());
    const lost = this.deps.registry.listLost(200).find((record) => record.pid === pid);
    return lost ? this.lostToDto(lost) : null;
  }

  async detail(pid: number): Promise<ProcessDetailDto | null> {
    const snapshot = await this.snapshot();
    const protectedPids = this.deps.terminator.protectedPids();
    const entry = snapshot.classified.get(pid);
    if (!entry) {
      const lost = this.deps.registry.listLost(200).find((record) => record.pid === pid);
      return lost ? { ...this.lostToDto(lost), tree: [], requiresAcknowledgement: false } : null;
    }
    const tree = collectTree(snapshot.all, pid).flatMap((info) => {
      const member = snapshot.classified.get(info.pid);
      return member ? [this.toDto(member, protectedPids)] : [];
    });
    return {
      ...this.toDto(entry, protectedPids),
      tree,
      requiresAcknowledgement: entry.status === 'unmanaged',
    };
  }

  /** Resolves many pids from one snapshot (used by port ownership). Unknown pids are absent. */
  async lookup(pids: readonly number[]): Promise<Map<number, ProcessDto>> {
    const snapshot = await this.snapshot();
    const protectedPids = this.deps.terminator.protectedPids();
    const result = new Map<number, ProcessDto>();
    for (const pid of pids) {
      const entry = snapshot.classified.get(pid);
      if (entry) result.set(pid, this.toDto(entry, protectedPids));
    }
    return result;
  }

  // ---- Stop ------------------------------------------------------------------------------

  async stop(
    pid: number,
    options: { acknowledged?: boolean; expectedStartTicks?: number } = {},
  ): Promise<StopProcessResultDto> {
    if (!Number.isInteger(pid) || pid <= 0) throw new ProcessNotFoundError(pid);
    if (this.deps.terminator.isProtected(pid)) throw new ProtectedProcessError(pid);

    const snapshot = await this.snapshot();
    const entry = snapshot.classified.get(pid);
    if (!entry || entry.info.state === 'Z' || entry.info.state === 'X') {
      throw new ProcessNotFoundError(pid);
    }
    const { expectedStartTicks } = options;
    if (expectedStartTicks !== undefined && expectedStartTicks !== entry.info.startTicks) {
      throw new ProcessIdentityMismatchError(
        pid,
        `its start identity is ${entry.info.startTicks}, not ${expectedStartTicks}.`,
      );
    }
    if (entry.status === 'unmanaged' && options.acknowledged !== true) {
      throw new AcknowledgementRequiredError(pid, entry.info.command);
    }

    if (entry.activeExecutionId !== null) {
      await this.deps.stopExecution(entry.activeExecutionId);
      const survivors = await this.survivors([entry.info]);
      return {
        pid,
        status: entry.status,
        outcome: 'stopped',
        method: 'execution_cancel',
        executionId: entry.activeExecutionId,
        signalled: [pid],
        killed: [],
        survivors,
      };
    }

    let result: TerminationResult;
    try {
      result = await this.deps.terminator.terminate(
        { pid, startTicks: entry.info.startTicks },
        { includeChildren: true, graceMs: this.deps.stopGraceMs ?? 2_000 },
      );
    } catch (error) {
      if (error instanceof ProcessTerminationError) {
        if (error.code === 'PROTECTED_PROCESS') throw new ProtectedProcessError(pid);
        if (error.code === 'IDENTITY_MISMATCH') {
          throw new ProcessIdentityMismatchError(pid, error.message);
        }
      }
      throw error;
    }
    if (entry.recordId !== null && result.survivors.length === 0) {
      this.deps.registry.markExited(entry.recordId, this.now());
    }
    return {
      pid,
      status: entry.status,
      outcome: result.alreadyGone ? 'already_exited' : 'stopped',
      method: 'terminate',
      executionId: entry.executionId,
      signalled: result.signalled,
      killed: result.killed,
      survivors: result.survivors,
    };
  }

  // ---- Internals -------------------------------------------------------------------------

  private async survivors(infos: readonly ProcessInfo[]): Promise<number[]> {
    const checks = await Promise.all(
      infos.map(async (info) => ({
        pid: info.pid,
        verdict: await this.deps.inspector.verifyIdentity({
          pid: info.pid,
          startTicks: info.startTicks,
        }),
      })),
    );
    return checks.filter(({ verdict }) => verdict.status === 'match').map(({ pid }) => pid);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private async snapshot(): Promise<Snapshot> {
    const all = await this.deps.inspector.list();
    const byPid = new Map(all.map((info) => [info.pid, info]));
    const children = new Map<number, ProcessInfo[]>();
    for (const info of all) {
      const siblings = children.get(info.ppid);
      if (siblings) siblings.push(info);
      else children.set(info.ppid, [info]);
    }
    const classified = new Map<number, Classified>();
    const claim = (root: Classified) => {
      if (classified.has(root.info.pid)) return;
      classified.set(root.info.pid, root);
      const queue: Array<{ info: ProcessInfo; depth: number }> = [{ info: root.info, depth: 0 }];
      while (queue.length > 0) {
        const { info, depth } = queue.shift() as { info: ProcessInfo; depth: number };
        for (const child of children.get(info.pid) ?? []) {
          if (child.pid === info.pid || classified.has(child.pid)) continue;
          classified.set(child.pid, {
            ...root,
            info: child,
            rootPid: root.info.pid,
            depth: depth + 1,
            recordId: null,
            activeExecutionId: null,
          });
          queue.push({ info: child, depth: depth + 1 });
        }
      }
    };

    const activeIds = new Set<string>();
    for (const ref of this.deps.active()) {
      activeIds.add(ref.identity.id);
      const verdict = matchIdentity(byPid.get(ref.identity.pid) ?? null, ref.identity);
      if (verdict.status !== 'match') continue;
      claim({
        info: verdict.process,
        status: 'managed',
        executionId: ref.executionId,
        projectId: ref.projectId,
        actionId: ref.actionId,
        rootPid: null,
        depth: 0,
        recordId: ref.identity.id,
        activeExecutionId: ref.executionId,
      });
    }

    let newlyLost = 0;
    for (const record of this.deps.registry.listRunning()) {
      // Still owned by this backend (or finishing right now): not an orphan, not lost.
      if (activeIds.has(record.id) || this.session.has(record.id)) continue;
      const verdict = matchIdentity(byPid.get(record.pid) ?? null, {
        pid: record.pid,
        startTicks: record.startTicks ?? undefined,
        startedAt: record.startedAt,
      });
      if (verdict.status === 'match') {
        claim({
          info: verdict.process,
          status: 'orphan',
          executionId: record.executionId,
          projectId: record.projectId,
          actionId: record.actionId,
          rootPid: null,
          depth: 0,
          recordId: record.id,
          activeExecutionId: null,
        });
      } else {
        const reason =
          verdict.status === 'dead'
            ? 'The process is no longer running.'
            : `The pid was reused by another process (${verdict.reason}).`;
        if (this.deps.registry.markLost(record.id, reason, this.now())) newlyLost += 1;
      }
    }

    for (const info of all) {
      if (classified.has(info.pid)) continue;
      classified.set(info.pid, {
        info,
        status: 'unmanaged',
        executionId: null,
        projectId: null,
        actionId: null,
        rootPid: null,
        depth: 0,
        recordId: null,
        activeExecutionId: null,
      });
    }
    return { all, classified, newlyLost };
  }

  /** Roots oldest first, each followed by its descendants in tree order. */
  private orderPortalTrees(entries: Classified[]): Classified[] {
    const roots = entries
      .filter((entry) => entry.rootPid === null)
      .sort(
        (left, right) =>
          left.info.startedAt - right.info.startedAt || left.info.pid - right.info.pid,
      );
    const byRoot = new Map<number, Classified[]>();
    for (const entry of entries) {
      if (entry.rootPid === null) continue;
      const group = byRoot.get(entry.rootPid);
      if (group) group.push(entry);
      else byRoot.set(entry.rootPid, [entry]);
    }
    const ordered: Classified[] = [];
    for (const root of roots) {
      ordered.push(root);
      const descendants = byRoot.get(root.info.pid) ?? [];
      const tree = collectTree(
        [root.info, ...descendants.map((entry) => entry.info)],
        root.info.pid,
      );
      const byPid = new Map(descendants.map((entry) => [entry.info.pid, entry]));
      for (const info of tree.slice(1)) {
        const member = byPid.get(info.pid);
        if (member) ordered.push(member);
      }
    }
    return ordered;
  }

  private recordText(record: ManagedProcessRecord): string {
    return [String(record.pid), record.command.executable, ...record.command.args]
      .join(' ')
      .toLowerCase();
  }

  private toDto(entry: Classified, protectedPids: ReadonlySet<number>): ProcessDto {
    const { info } = entry;
    return {
      pid: info.pid,
      ppid: info.ppid,
      startTicks: info.startTicks,
      startedAt: info.startedAt,
      name: info.name,
      command: info.command,
      args: info.args,
      user: info.user ?? (info.uid === undefined ? null : String(info.uid)),
      status: entry.status,
      managed: entry.status === 'managed' || entry.status === 'orphan',
      executionId: entry.executionId,
      projectId: entry.projectId,
      actionId: entry.actionId,
      rootPid: entry.rootPid,
      depth: entry.depth,
      kernelState: info.state,
      cpuTimeMs: info.cpuTimeMs,
      rssBytes: info.rssBytes,
      threads: info.threads,
      lostReason: null,
      protected: protectedPids.has(info.pid) || info.pid <= 2,
    };
  }

  private lostToDto(record: ManagedProcessRecord): ProcessDto {
    return {
      pid: record.pid,
      ppid: null,
      startTicks: record.startTicks,
      startedAt: record.startedAt,
      name: record.command.executable,
      command: record.command.executable,
      args: record.command.args,
      user: null,
      status: 'lost',
      managed: false,
      executionId: record.executionId,
      projectId: record.projectId,
      actionId: record.actionId,
      rootPid: null,
      depth: 0,
      kernelState: null,
      cpuTimeMs: null,
      rssBytes: null,
      threads: null,
      lostReason: record.lostReason,
      protected: false,
    };
  }
}
