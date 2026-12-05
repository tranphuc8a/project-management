import { platform as osPlatform, uptime as osUptime } from 'node:os';
import type {
  AlertDto,
  DashboardSummaryDto,
  ExecutionBriefDto,
  ExecutionSummaryDto,
  FirstErrorLocationDto,
  MetricReadingDto,
  MetricsSeriesDto,
  MetricsSeriesQuery,
  MonitoringErrorCode,
  PortConflictDto,
  PortListDto,
  PortsSummaryDto,
  ProcessListDto,
  ProcessesSummaryDto,
  ProjectSummaryDto,
  SampleResultDto,
  SourceStatusDto,
  SystemSummaryDto,
  WorkspaceBriefDto,
  WorkspacesSummaryDto,
} from '@dwp/contracts';
import type {
  EventsRepository,
  ExecutionListOptions,
  ExecutionRecord,
  MetricSampleInput,
  MetricsRepository,
  ProjectRecord,
  ProjectsRepository,
  WorkspaceRecord,
} from '@dwp/storage';
import type { WorkspaceRun, WorkspaceStatus } from '../workspaces/types';
import { createSystemProbe, type ProbeReading, type SystemProbe } from './system-probe';

export class MonitoringError extends Error {
  readonly code: MonitoringErrorCode;

  constructor(code: MonitoringErrorCode, message: string) {
    super(message);
    this.name = 'MonitoringError';
    this.code = code;
  }
}

export interface MonitoringThresholds {
  cpuPercent?: number;
  memoryPercent?: number;
  diskPercent?: number;
}

export interface MonitoringServiceDeps {
  projects: Pick<ProjectsRepository, 'listProjects' | 'getProject'>;
  executions: {
    queue(): { queued: ExecutionRecord[]; running: ExecutionRecord[] };
    list(options?: ExecutionListOptions): ExecutionRecord[];
    get(executionId: string): ExecutionRecord | null;
  };
  processes: { list(options?: { scope?: 'portal'; limit?: number }): Promise<ProcessListDto> };
  ports: { list(): Promise<PortListDto> };
  workspaces: {
    listWorkspaces(): WorkspaceRecord[];
    status(workspaceId: string): WorkspaceStatus;
    latestRun(workspaceId: string, operation?: 'start' | 'stop'): WorkspaceRun | null;
  };
  events: Pick<EventsRepository, 'countUnread'>;
  metrics: MetricsRepository;
  /** `NotificationsService.firstErrorLocation`; without it execution summaries omit the line. */
  firstError?: (executionId: string) => Promise<FirstErrorLocationDto | null>;
  system?: SystemProbe;
  now?: () => number;
  /** Samples older than this are deleted after each sample. Default 7 days. */
  retentionMaxAgeMs?: number;
  /** At most this many samples are kept. Default 50 000. */
  retentionMaxSamples?: number;
  /** Alert when a reading reaches these percentages. Defaults 95 (CPU), 90 (memory), 90 (disk). */
  thresholds?: MonitoringThresholds;
  /** Receives failures of the periodic sampler. */
  onError?: (error: unknown) => void;
}

export interface DashboardOptions {
  /** Failures newer than this count as recent. Default 60 minutes. */
  recentMinutes?: number;
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const FAILURE_STATES = ['failed', 'timed_out'] as const;
const MAX_LISTED_FAILURES = 5;
const PROJECT_PAGE = 1000;

export const DEFAULT_SAMPLE_INTERVAL_MS = 30_000;
export const MIN_SAMPLE_INTERVAL_MS = 1000;

interface Observed<T> {
  status: SourceStatusDto;
  asOf: number | null;
  reason: string | null;
  data: T | null;
}

function brief(execution: ExecutionRecord): ExecutionBriefDto {
  return {
    id: execution.id,
    projectId: execution.projectId,
    actionName: execution.actionName,
    state: execution.state,
    exitCode: execution.exitCode,
    endedAt: execution.endedAt,
    durationMs: execution.durationMs,
  };
}

function reading(probe: ProbeReading, ts: number): MetricReadingDto {
  return probe.ok
    ? { available: true, value: probe.value, ts }
    : { available: false, reason: probe.reason };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Read-only summaries for the dashboard and retained metrics. Everything shown is read from the
 * running portal (executions, processes, ports, workspaces) or the OS at request time; when a
 * source cannot be read the summary says so (`unavailable`, or `last-known` with the time it was
 * read) instead of inventing numbers.
 */
export class MonitoringService {
  private readonly deps: MonitoringServiceDeps;
  private readonly probe: SystemProbe;
  private timer: ReturnType<typeof setInterval> | undefined;
  private sampling: Promise<SampleResultDto> | undefined;
  private lastProcesses: { at: number; data: ProcessListDto } | undefined;
  private lastPorts: { at: number; data: PortListDto } | undefined;

  constructor(deps: MonitoringServiceDeps) {
    this.deps = deps;
    this.probe = deps.system ?? createSystemProbe();
  }

  // ---- Summaries --------------------------------------------------------------------------

  async dashboard(options: DashboardOptions = {}): Promise<DashboardSummaryDto> {
    const now = this.now();
    const windowMs = (options.recentMinutes ?? 60) * MINUTE_MS;
    const [system, processes, ports] = await Promise.all([
      this.systemSummary(),
      this.processSummary(),
      this.portSummary(),
    ]);
    const executions = this.executionsSummary(windowMs);
    const workspaces = this.workspaceSummary();
    const projects = this.projectCounts();
    return {
      generatedAt: now,
      system,
      projects,
      executions,
      processes,
      ports,
      workspaces,
      notifications: { unread: this.deps.events.countUnread() },
      alerts: this.alerts(system, executions.recentFailures, processes, ports),
    };
  }

  async systemSummary(): Promise<SystemSummaryDto> {
    const now = this.now();
    const [cpu, memory, disk] = await Promise.all([
      this.probe.cpuPercent(),
      this.probe.memoryPercent(),
      this.probe.diskPercent(),
    ]);
    return {
      cpu: reading(cpu, now),
      memory: reading(memory, now),
      disk: reading(disk, now),
      platform: osPlatform(),
      uptimeSeconds: Math.round(osUptime()),
    };
  }

  async processSummary(): Promise<ProcessesSummaryDto> {
    const observed = await this.observe(
      () => this.deps.processes.list({ scope: 'portal', limit: 1000 }),
      () => this.lastProcesses,
      (value) => {
        this.lastProcesses = value;
      },
    );
    const list = observed.data?.processes ?? [];
    return {
      status: observed.status,
      asOf: observed.asOf,
      reason: observed.reason,
      managed: list.filter((entry) => entry.status === 'managed').length,
      orphan: list.filter((entry) => entry.status === 'orphan').length,
      lost: list.filter((entry) => entry.status === 'lost').length,
    };
  }

  async portSummary(): Promise<PortsSummaryDto> {
    const observed = await this.observe(
      () => this.deps.ports.list(),
      () => this.lastPorts,
      (value) => {
        this.lastPorts = value;
      },
    );
    const listeners = observed.data?.listeners ?? [];
    // A binding is a conflict when its port is held by something other than a managed process of
    // a project that expects the port; being busy by the project's own action is expected.
    const byPort = new Map<number, PortConflictDto>();
    for (const listener of listeners) {
      if (listener.bindings.length === 0) continue;
      const expected = new Set(listener.bindings.map((binding) => binding.projectId));
      const ownedByExpected =
        listener.owner !== null &&
        listener.owner.managed &&
        listener.owner.projectId !== null &&
        expected.has(listener.owner.projectId);
      if (ownedByExpected) continue;
      const existing = byPort.get(listener.port);
      if (existing) {
        for (const projectId of expected) {
          if (!existing.projectIds.includes(projectId)) existing.projectIds.push(projectId);
        }
        continue;
      }
      byPort.set(listener.port, {
        port: listener.port,
        projectIds: [...expected].sort(),
        owner: listener.owner
          ? {
              pid: listener.owner.pid,
              command: listener.owner.command,
              managed: listener.owner.managed,
            }
          : null,
      });
    }
    return {
      status: observed.status,
      asOf: observed.asOf,
      reason: observed.reason,
      listening: new Set(listeners.map((listener) => listener.port)).size,
      conflicts: [...byPort.values()].sort((left, right) => left.port - right.port),
    };
  }

  workspaceSummary(): WorkspacesSummaryDto {
    const items = this.deps.workspaces.listWorkspaces().map((workspace): WorkspaceBriefDto => {
      const status = this.deps.workspaces.status(workspace.id);
      const live = status.members.filter(
        (member) => member.state === 'starting' || member.state === 'running',
      );
      const configured = status.members.filter((member) => member.state !== 'unconfigured');
      const state: WorkspaceBriefDto['state'] = live.some((member) => member.state === 'starting')
        ? 'starting'
        : live.length > 0
          ? 'running'
          : configured.length === 0 && status.members.length > 0
            ? 'unconfigured'
            : 'idle';
      return {
        id: workspace.id,
        name: workspace.name,
        state,
        activeMembers: live.length,
        members: status.members.length,
        lastRunStatus: this.deps.workspaces.latestRun(workspace.id, 'start')?.status ?? null,
      };
    });
    return {
      total: items.length,
      active: items.filter((item) => item.activeMembers > 0).length,
      items,
    };
  }

  async projectSummary(
    projectId: string,
    options: DashboardOptions = {},
  ): Promise<ProjectSummaryDto> {
    const project: ProjectRecord | null = this.deps.projects.getProject(projectId);
    if (!project) {
      throw new MonitoringError('PROJECT_NOT_FOUND', `Project not found: ${projectId}`);
    }
    const windowMs = (options.recentMinutes ?? 60) * MINUTE_MS;
    const [processList, ports] = await Promise.all([
      this.observe(
        () => this.deps.processes.list({ scope: 'portal', limit: 1000 }),
        () => this.lastProcesses,
        (value) => {
          this.lastProcesses = value;
        },
      ),
      this.portSummary(),
    ]);
    const { queued, running } = this.deps.executions.queue();
    const failures = this.recentFailures(windowMs, projectId);
    const last = this.deps.executions.list({ projectId, limit: 1 })[0];
    return {
      projectId,
      name: project.name,
      executions: {
        running: running.filter((execution) => execution.projectId === projectId).length,
        queued: queued.filter((execution) => execution.projectId === projectId).length,
        recentFailed: failures.length,
        recentWindowMs: windowMs,
        last: last === undefined ? null : brief(last),
        recentFailures: failures.slice(0, MAX_LISTED_FAILURES).map(brief),
      },
      processes: {
        status: processList.status,
        asOf: processList.asOf,
        reason: processList.reason,
        count: (processList.data?.processes ?? []).filter(
          (entry) =>
            entry.projectId === projectId &&
            (entry.status === 'managed' || entry.status === 'orphan'),
        ).length,
      },
      ports: {
        ...ports,
        conflicts: ports.conflicts.filter((c) => c.projectIds.includes(projectId)),
      },
      notifications: { unread: this.deps.events.countUnread({ projectId }) },
    };
  }

  /** One execution with, for a failed one, the line to jump to (SC-004). */
  async executionSummary(executionId: string): Promise<ExecutionSummaryDto> {
    const execution = this.deps.executions.get(executionId);
    if (!execution) {
      throw new MonitoringError('EXECUTION_NOT_FOUND', `Execution not found: ${executionId}`);
    }
    const failed = execution.state === 'failed' || execution.state === 'timed_out';
    return {
      ...brief(execution),
      actionId: execution.actionId,
      startedAt: execution.startedAt,
      queuedAt: execution.queuedAt,
      firstError: failed && this.deps.firstError ? await this.deps.firstError(executionId) : null,
    };
  }

  // ---- Metrics ----------------------------------------------------------------------------

  /**
   * Reads every metric once and stores the ones that could be read; a metric that cannot be read
   * is reported in `unavailable` and nothing is stored for it. Concurrent calls share one run.
   */
  sample(): Promise<SampleResultDto> {
    this.sampling ??= this.runSample().finally(() => {
      this.sampling = undefined;
    });
    return this.sampling;
  }

  series(query: MetricsSeriesQuery): MetricsSeriesDto {
    const series = this.deps.metrics.series({
      kind: query.kind,
      ...(query.from === undefined ? {} : { from: query.from }),
      ...(query.to === undefined ? {} : { to: query.to }),
      maxPoints: query.maxPoints,
    });
    return {
      kind: series.kind,
      points: series.points,
      from: query.from ?? null,
      to: query.to ?? null,
      downsampled: series.downsampled,
      samples: series.samples,
      latest: this.deps.metrics.latest(query.kind),
    };
  }

  /** Deletes samples past the retention limits; returns how many were removed. */
  pruneMetrics(): number {
    return this.deps.metrics.prune({
      before: this.now() - (this.deps.retentionMaxAgeMs ?? 7 * DAY_MS),
      keepLatest: this.deps.retentionMaxSamples ?? 50_000,
    });
  }

  /** Starts periodic sampling (idempotent). The timer never keeps the process alive. */
  start(intervalMs = DEFAULT_SAMPLE_INTERVAL_MS, options: { immediate?: boolean } = {}): void {
    if (!Number.isFinite(intervalMs) || intervalMs < MIN_SAMPLE_INTERVAL_MS) {
      throw new RangeError(`The sampling interval must be at least ${MIN_SAMPLE_INTERVAL_MS} ms.`);
    }
    if (this.timer !== undefined) return;
    const run = () => {
      this.sample().catch((error: unknown) => this.deps.onError?.(error));
    };
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
    if (options.immediate !== false) run();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Resolves when no sampling run is in progress (used to stop before the database closes). */
  async whenIdle(): Promise<void> {
    await this.sampling?.then(
      () => undefined,
      () => undefined,
    );
  }

  get running(): boolean {
    return this.timer !== undefined;
  }

  // ---- Internals --------------------------------------------------------------------------

  private async runSample(): Promise<SampleResultDto> {
    const ts = this.now();
    const samples: MetricSampleInput[] = [];
    const unavailable: SampleResultDto['unavailable'] = [];
    const add = (kind: string, value: ProbeReading) => {
      if (value.ok) samples.push({ ts, kind, value: value.value });
      else unavailable.push({ kind, reason: value.reason });
    };

    const [cpu, memory, disk, processes, ports] = await Promise.all([
      this.probe.cpuPercent(),
      this.probe.memoryPercent(),
      this.probe.diskPercent(),
      this.processSummary(),
      this.portSummary(),
    ]);
    add('system.cpu_percent', cpu);
    add('system.memory_percent', memory);
    add('system.disk_percent', disk);

    const queue = this.deps.executions.queue();
    add('executions.running', { ok: true, value: queue.running.length });
    add('executions.queued', { ok: true, value: queue.queued.length });

    // only a fresh reading is stored: last-known values would be old numbers under a new timestamp
    const liveProcesses: ProbeReading =
      processes.status === 'live'
        ? { ok: true, value: processes.managed }
        : { ok: false, reason: processes.reason ?? 'Processes could not be read.' };
    add('processes.managed', liveProcesses);
    add(
      'processes.orphan',
      processes.status === 'live' ? { ok: true, value: processes.orphan } : liveProcesses,
    );
    add(
      'ports.listening',
      ports.status === 'live'
        ? { ok: true, value: ports.listening }
        : { ok: false, reason: ports.reason ?? 'Ports could not be read.' },
    );

    const stored = this.deps.metrics.insertMany(samples);
    try {
      this.pruneMetrics();
    } catch (error) {
      this.deps.onError?.(error);
    }
    return { ts, stored, unavailable };
  }

  private async observe<T>(
    read: () => Promise<T>,
    last: () => { at: number; data: T } | undefined,
    remember: (value: { at: number; data: T }) => void,
  ): Promise<Observed<T>> {
    try {
      const data = await read();
      const at = this.now();
      remember({ at, data });
      return { status: 'live', asOf: at, reason: null, data };
    } catch (error) {
      const previous = last();
      const reason = message(error);
      return previous
        ? { status: 'last-known', asOf: previous.at, reason, data: previous.data }
        : { status: 'unavailable', asOf: null, reason, data: null };
    }
  }

  private projectCounts(): { total: number; archived: number } {
    let total = 0;
    let archived = 0;
    for (let offset = 0; ; offset += PROJECT_PAGE) {
      const page = this.deps.projects.listProjects({
        includeArchived: true,
        limit: PROJECT_PAGE,
        offset,
      });
      total += page.length;
      archived += page.filter((project) => project.archived).length;
      if (page.length < PROJECT_PAGE) return { total, archived };
    }
  }

  private recentFailures(windowMs: number, projectId?: string): ExecutionRecord[] {
    const since = this.now() - windowMs;
    return FAILURE_STATES.flatMap((state) =>
      this.deps.executions.list({
        state,
        limit: 100,
        ...(projectId === undefined ? {} : { projectId }),
      }),
    )
      .filter((execution) => (execution.endedAt ?? 0) >= since)
      .sort((left, right) => (right.endedAt ?? 0) - (left.endedAt ?? 0));
  }

  private executionsSummary(windowMs: number): DashboardSummaryDto['executions'] {
    const { queued, running } = this.deps.executions.queue();
    const failures = this.recentFailures(windowMs);
    return {
      running: running.length,
      queued: queued.length,
      recentFailed: failures.length,
      recentWindowMs: windowMs,
      recentFailures: failures.slice(0, MAX_LISTED_FAILURES).map(brief),
    };
  }

  private alerts(
    system: SystemSummaryDto,
    failures: readonly ExecutionBriefDto[],
    processes: ProcessesSummaryDto,
    ports: PortsSummaryDto,
  ): AlertDto[] {
    const alerts: AlertDto[] = failures.map((failure) => ({
      id: `execution:${failure.id}`,
      kind: 'execution_failed',
      severity: 'error',
      title: `${failure.actionName} ${failure.state === 'timed_out' ? 'timed out' : 'failed'}`,
      detail:
        failure.exitCode === null ? 'No exit code was recorded.' : `Exit code ${failure.exitCode}.`,
      titleKey: failure.state === 'timed_out' ? 'execution_timed_out' : 'execution_failed',
      detailKey: failure.exitCode === null ? 'execution_no_exit_code' : 'execution_exit_code',
      params:
        failure.exitCode === null
          ? { action: failure.actionName }
          : { action: failure.actionName, code: failure.exitCode },
      projectId: failure.projectId,
      executionId: failure.id,
      at: failure.endedAt,
    }));
    if (processes.orphan > 0) {
      alerts.push({
        id: 'process-orphans',
        kind: 'process_orphan',
        severity: 'warning',
        title: `${processes.orphan} orphan process${processes.orphan === 1 ? '' : 'es'}`,
        detail: 'Started by the portal, still running, but no execution owns them.',
        titleKey: 'process_orphans',
        detailKey: 'orphans_unowned',
        params: { count: processes.orphan },
        projectId: null,
        executionId: null,
        at: processes.asOf,
      });
    }
    for (const conflict of ports.conflicts) {
      alerts.push({
        id: `port:${conflict.port}`,
        kind: 'port_conflict',
        severity: 'warning',
        title: `Port ${conflict.port} is in use`,
        detail: conflict.owner
          ? `${conflict.owner.command} (pid ${conflict.owner.pid}) holds a port a project expects.`
          : 'A process holds a port a project expects.',
        titleKey: 'port_in_use',
        detailKey: conflict.owner ? 'port_owner' : 'port_other_process',
        params: conflict.owner
          ? { port: conflict.port, command: conflict.owner.command, pid: conflict.owner.pid }
          : { port: conflict.port },
        projectId: conflict.projectIds.length === 1 ? (conflict.projectIds[0] ?? null) : null,
        executionId: null,
        at: ports.asOf,
      });
    }
    const limits = {
      cpu: this.deps.thresholds?.cpuPercent ?? 95,
      memory: this.deps.thresholds?.memoryPercent ?? 90,
      disk: this.deps.thresholds?.diskPercent ?? 90,
    };
    for (const [name, metric, limit, titleKey] of [
      ['CPU', system.cpu, limits.cpu, 'threshold_cpu'],
      ['Memory', system.memory, limits.memory, 'threshold_memory'],
      ['Disk', system.disk, limits.disk, 'threshold_disk'],
    ] as const) {
      if (metric.available && metric.value >= limit) {
        alerts.push({
          id: `threshold:${name.toLowerCase()}`,
          kind: 'threshold',
          severity: 'warning',
          title: `${name} use is ${metric.value}%`,
          detail: `At or above the ${limit}% threshold.`,
          titleKey,
          detailKey: 'threshold_limit',
          params: { value: metric.value, limit },
          projectId: null,
          executionId: null,
          at: metric.ts,
        });
      }
    }
    const rank = { error: 0, warning: 1, info: 2 } as const;
    return alerts.sort(
      (left, right) =>
        rank[left.severity] - rank[right.severity] || (right.at ?? 0) - (left.at ?? 0),
    );
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
