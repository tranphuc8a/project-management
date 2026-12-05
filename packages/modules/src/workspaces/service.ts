import { randomUUID } from 'node:crypto';
import {
  analyzeWorkspaceGraph,
  blockedBy,
  criticalPath,
  DuplicateStartError,
  startOrder,
  stopOrder,
  strongSubgraph,
  topologicalLayers,
  dependenciesOf,
  dependentsOf,
  type DagEdgeCondition,
  type GraphAnalysis,
  type GraphNodeInfo,
  type WorkspaceGraph,
} from '@dwp/core';
import type {
  CreateWorkspaceInput,
  ExecutionListOptions,
  ExecutionRecord,
  ProjectsRepository,
  ReplaceWorkspaceGraphInput,
  UpdateWorkspaceInput,
  UpdateWorkspaceMemberInput,
  WorkspaceDependencyRecord,
  WorkspaceDetailRecord,
  WorkspaceMemberInput,
  WorkspaceMemberRecord,
  WorkspaceRecord,
  WorkspacesRepository,
} from '@dwp/storage';
import { WorkspaceNotFoundError } from '@dwp/storage';
import type { ExecutionEvent } from '../executions/service';
import {
  WorkspaceBusyError,
  WorkspaceClosedError,
  WorkspaceNotReadyError,
  WorkspaceRunNotFoundError,
} from './errors';
import type {
  StartWorkspaceOptions,
  WorkspaceEvent,
  WorkspaceGraphValidation,
  WorkspaceGraphView,
  WorkspaceMemberLiveState,
  WorkspaceMemberReadinessReport,
  WorkspaceMemberState,
  WorkspaceMemberStatus,
  WorkspaceReadiness,
  WorkspaceReadinessIssue,
  WorkspaceRun,
  WorkspaceRunMember,
  WorkspaceRunOperation,
  WorkspaceRunReason,
  WorkspaceRunReasonCode,
  WorkspaceRunStatus,
  WorkspaceStatus,
} from './types';

/** How long an execution must stay `running` before dependents may start. */
export const DEFAULT_SETTLE_MS = 300;
/** How long to wait for one dependency to become ready before giving up on it. */
export const DEFAULT_READY_TIMEOUT_MS = 120_000;
const DEFAULT_POLL_INTERVAL_MS = 20;
const DEFAULT_MAX_RUNS = 50;

/** The slice of `ExecutionService` the orchestration needs (kept narrow for tests and wiring). */
export interface WorkspaceExecutionPort {
  startAction(
    actionId: string,
    options?: { workspaceId?: string; envOverrides?: Record<string, string> },
  ): ExecutionRecord;
  cancel(executionId: string): Promise<ExecutionRecord>;
  get(executionId: string): ExecutionRecord | null;
  list(options?: ExecutionListOptions): ExecutionRecord[];
}

export interface WorkspacesServiceDeps {
  repository: WorkspacesRepository;
  projects: ProjectsRepository;
  executions: WorkspaceExecutionPort;
  /** Receives every change of a run (the server forwards it to realtime). Must not throw. */
  publish?: (event: WorkspaceEvent) => void;
  settleMs?: number;
  readyTimeoutMs?: number;
  pollIntervalMs?: number;
  /** Finished runs kept in memory (oldest dropped first). Default 50. */
  maxRuns?: number;
  newId?: () => string;
  now?: () => number;
}

type Outcome = 'ready' | 'skipped' | 'failed' | 'blocked' | 'cancelled';

interface RunInternal {
  view: WorkspaceRun;
  graph: WorkspaceGraph;
  cancelRequested: boolean;
  done: Promise<void>;
}

const ACTIVE_STATES = ['queued', 'starting', 'running'] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const REASON_TEXT: Record<
  WorkspaceRunReasonCode,
  (params: Record<string, string | number>) => string
> = {
  start_cancelled: () => 'The start was cancelled.',
  dependency_blocked: (p) => `Blocked because a dependency did not start: ${p.names}.`,
  no_start_action: () => 'No start action is configured.',
  execution_record_missing: () => 'The execution record disappeared.',
  process_failed_to_start: () => 'The process failed to start.',
  process_exit_code: (p) => `The process exited with code ${p.code}.`,
  process_timed_out: () => 'The process timed out.',
  cancelled_before_ready: () => 'The execution was cancelled before it became ready.',
  finish_timeout: (p) => `Did not finish within ${p.ms} ms.`,
  ready_timeout: (p) => `Did not become ready within ${p.ms} ms.`,
  not_running: () => 'It was not running.',
  still_running_after_stop: () => 'It is still running after the stop.',
  stop_failed: (p) => `Could not stop it: ${p.detail}`,
};

/** A reason with its English text (kept for old clients and logs) and its stable code. */
function reasonOf(
  reasonCode: WorkspaceRunReasonCode,
  reasonParams?: Record<string, string | number>,
): WorkspaceRunReason {
  return {
    reason: REASON_TEXT[reasonCode](reasonParams ?? {}),
    reasonCode,
    ...(reasonParams ? { reasonParams } : {}),
  };
}

function exitReason(exitCode: number | null): WorkspaceRunReason {
  return exitCode === null
    ? reasonOf('process_failed_to_start')
    : reasonOf('process_exit_code', { code: exitCode });
}

/** Sets the reason fields of a member; the code fields exist only while the reason has a code. */
function applyReason(member: WorkspaceRunMember, reason: Partial<WorkspaceRunReason>): void {
  member.reason = reason.reason ?? null;
  if (reason.reasonCode) member.reasonCode = reason.reasonCode;
  else delete member.reasonCode;
  if (reason.reasonParams) member.reasonParams = reason.reasonParams;
  else delete member.reasonParams;
}

/**
 * Starts and stops groups of projects in dependency order (US6).
 *
 * `start` returns at once with a run id; progress arrives through `publish` and `getRun`.
 * Each member waits only for the members it depends on, so independent chains do not hold each
 * other back, and a dependency always starts (and becomes ready) before its dependents.
 */
export class WorkspacesService {
  private readonly deps: WorkspacesServiceDeps;
  private readonly runs = new Map<string, RunInternal>();
  /** executionId -> member of the latest start run that owns it. */
  private readonly executionOwners = new Map<string, { run: RunInternal; memberId: string }>();
  private closed = false;

  constructor(deps: WorkspacesServiceDeps) {
    this.deps = deps;
  }

  // --- CRUD ----------------------------------------------------------------------------------

  listWorkspaces(): WorkspaceRecord[] {
    return this.deps.repository.listWorkspaces();
  }

  getWorkspace(workspaceId: string): WorkspaceRecord | null {
    return this.deps.repository.getWorkspace(workspaceId);
  }

  getDetail(workspaceId: string): WorkspaceDetailRecord | null {
    return this.deps.repository.getDetail(workspaceId);
  }

  createWorkspace(input: CreateWorkspaceInput): WorkspaceRecord {
    return this.deps.repository.createWorkspace(input);
  }

  updateWorkspace(workspaceId: string, update: UpdateWorkspaceInput): WorkspaceRecord {
    // Settings are part of the graph: locked while a run orchestrates it (name/description are not).
    if (update.maxConcurrency !== undefined || update.failurePolicy !== undefined) {
      this.assertGraphEditable(workspaceId);
    }
    return this.deps.repository.updateWorkspace(workspaceId, update);
  }

  /**
   * Removes the workspace record only: its members' executions keep running and projects, actions
   * and history stay. Refused while a start/stop run is orchestrating it.
   */
  deleteWorkspace(workspaceId: string): boolean {
    const active = this.activeRun(workspaceId);
    if (active) throw new WorkspaceBusyError(workspaceId, active.view.id, active.view.operation);
    const deleted = this.deps.repository.deleteWorkspace(workspaceId);
    if (deleted) this.forgetRuns(workspaceId);
    return deleted;
  }

  addMember(workspaceId: string, input: WorkspaceMemberInput): WorkspaceMemberRecord {
    this.assertGraphEditable(workspaceId);
    return this.deps.repository.addMember(workspaceId, input);
  }

  updateMember(memberId: string, update: UpdateWorkspaceMemberInput): WorkspaceMemberRecord {
    const current = this.deps.repository.getMember(memberId);
    if (current) this.assertGraphEditable(current.workspaceId);
    return this.deps.repository.updateMember(memberId, update);
  }

  removeMember(memberId: string): boolean {
    const current = this.deps.repository.getMember(memberId);
    if (current) this.assertGraphEditable(current.workspaceId);
    return this.deps.repository.removeMember(memberId);
  }

  addDependency(
    workspaceId: string,
    memberId: string,
    dependsOnMemberId: string,
    condition?: DagEdgeCondition,
  ): WorkspaceDependencyRecord {
    this.assertGraphEditable(workspaceId);
    return this.deps.repository.addDependency(workspaceId, memberId, dependsOnMemberId, condition);
  }

  /** Changes the condition of an existing edge; null when the edge does not exist. */
  setDependencyCondition(
    workspaceId: string,
    memberId: string,
    dependsOnMemberId: string,
    condition: DagEdgeCondition,
  ): WorkspaceDependencyRecord | null {
    this.assertGraphEditable(workspaceId);
    return this.deps.repository.setDependencyCondition(
      workspaceId,
      memberId,
      dependsOnMemberId,
      condition,
    );
  }

  removeDependency(workspaceId: string, memberId: string, dependsOnMemberId: string): boolean {
    this.assertGraphEditable(workspaceId);
    return this.deps.repository.removeDependency(workspaceId, memberId, dependsOnMemberId);
  }

  /**
   * Replaces the whole member/dependency graph atomically (validated: acyclic, same workspace).
   * With `baseRevision` the save is refused when the stored graph moved on (`WorkspaceGraphStaleError`).
   */
  replaceGraph(workspaceId: string, input: ReplaceWorkspaceGraphInput): WorkspaceDetailRecord {
    this.assertGraphEditable(workspaceId);
    return this.deps.repository.replaceGraph(workspaceId, input);
  }

  /**
   * Checks a proposed graph without saving it: every structural problem at once, the references
   * (project exists, action belongs to the project) and non-blocking warnings. Members with an id
   * of this workspace keep their stored node policy when the proposal leaves it out.
   */
  validateGraph(workspaceId: string, input: ReplaceWorkspaceGraphInput): WorkspaceGraphValidation {
    this.requireWorkspace(workspaceId);
    const stored = new Map(
      this.deps.repository.listMembers(workspaceId).map((member) => [member.id, member]),
    );
    const references: WorkspaceGraphValidation['issues'] = [];
    const members: GraphNodeInfo[] = [];
    input.members.forEach((member, index) => {
      const id = member.id ?? `#${index}`;
      const current = stored.get(id);
      const project = this.deps.projects.getProject(member.projectId);
      const actionId =
        member.actionId === undefined ? (current?.actionId ?? null) : member.actionId;
      const action = actionId === null ? null : this.deps.projects.getAction(actionId);
      if (!project || (actionId !== null && (!action || action.projectId !== member.projectId))) {
        references.push({
          code: 'reference_invalid',
          memberId: id,
          projectId: member.projectId,
          actionId,
        });
      }
      const retry = member.retry === undefined ? current?.retry : member.retry;
      members.push({
        id,
        readiness: member.readiness ?? current?.readiness ?? 'running',
        enabled: member.enabled ?? current?.enabled ?? true,
        hasAction: action !== null && action !== undefined,
        retryMaxAttempts: retry?.maxAttempts ?? null,
        actionMaxAttempts: action?.maxAttempts ?? null,
      });
    });
    const analysis: GraphAnalysis = analyzeWorkspaceGraph({
      members,
      dependencies: input.dependencies,
    });
    const issues = [...analysis.issues, ...references];
    return {
      valid: issues.length === 0,
      issues,
      warnings: analysis.warnings,
      layers: issues.length === 0 ? analysis.layers : [],
    };
  }

  /** The dependency graph with its layers, critical path and start/stop orders. */
  graph(workspaceId: string): WorkspaceGraphView {
    const workspace = this.requireWorkspace(workspaceId);
    const graph = this.deps.repository.getGraph(workspaceId);
    return {
      workspaceId,
      members: [...graph.members],
      dependencies: graph.dependencies.map((edge) => ({
        ...edge,
        condition: edge.condition ?? 'on_ready',
      })),
      revision: workspace.graphRevision,
      criticalPath: criticalPath(graph),
      layers: topologicalLayers(graph),
      startOrder: startOrder(graph),
      stopOrder: stopOrder(strongSubgraph(graph)),
    };
  }

  // --- readiness and status ------------------------------------------------------------------

  /** Which members can be started as configured; nothing is started or changed. */
  readiness(workspaceId: string): WorkspaceReadiness {
    this.requireWorkspace(workspaceId);
    const members: WorkspaceMemberReadinessReport[] = [];
    const issues: WorkspaceReadinessIssue[] = [];
    for (const member of this.deps.repository.listMembers(workspaceId)) {
      const names = this.names(member);
      const codes: WorkspaceMemberReadinessReport['issues'] = [];
      if (member.actionId === null) codes.push('no_action');
      else if (!this.deps.projects.getAction(member.actionId)) codes.push('action_not_found');
      members.push({
        memberId: member.id,
        projectId: member.projectId,
        projectName: names.projectName,
        actionId: member.actionId,
        actionName: names.actionName,
        ready: codes.length === 0,
        issues: codes,
      });
      for (const code of codes) {
        issues.push({ memberId: member.id, projectId: member.projectId, code });
      }
    }
    return { workspaceId, ready: issues.length === 0, members, issues };
  }

  /** Live state of every member: what its action is doing now, whether or not a run exists. */
  status(workspaceId: string): WorkspaceStatus {
    this.requireWorkspace(workspaceId);
    const members: WorkspaceMemberStatus[] = this.deps.repository
      .listMembers(workspaceId)
      .map((member) => {
        if (member.actionId === null) {
          return this.liveStatus(member, 'unconfigured', null, null);
        }
        const active = this.activeExecution(member.actionId);
        const last =
          active ?? this.deps.executions.list({ actionId: member.actionId, limit: 1 })[0];
        const state: WorkspaceMemberLiveState = !active
          ? 'idle'
          : active.state === 'running'
            ? 'running'
            : 'starting';
        return this.liveStatus(member, state, active?.id ?? null, last?.state ?? null);
      });
    return { workspaceId, members, activeRunId: this.activeRun(workspaceId)?.view.id ?? null };
  }

  // --- runs ----------------------------------------------------------------------------------

  getRun(runId: string): WorkspaceRun {
    const run = this.runs.get(runId);
    if (!run) throw new WorkspaceRunNotFoundError(runId);
    return this.snapshot(run);
  }

  /** Runs of a workspace, newest first. */
  listRuns(workspaceId: string, operation?: WorkspaceRunOperation): WorkspaceRun[] {
    return [...this.runs.values()]
      .filter(
        (run) =>
          run.view.workspaceId === workspaceId &&
          (operation === undefined || run.view.operation === operation),
      )
      .reverse()
      .map((run) => this.snapshot(run));
  }

  latestRun(workspaceId: string, operation?: WorkspaceRunOperation): WorkspaceRun | null {
    return this.listRuns(workspaceId, operation)[0] ?? null;
  }

  /**
   * Starts every member in dependency order. Returns immediately with the new run (all members
   * `pending`, or already `starting`); follow it through `publish`/`getRun`.
   *
   * A dependency that fails leaves its (transitive) dependents `blocked` without starting them;
   * independent members still start, and nothing already running is rolled back. A member whose
   * action is already running is adopted instead of started twice.
   *
   * @throws WorkspaceBusyError when a start/stop run is in progress for this workspace
   * @throws WorkspaceNotReadyError when a member has no runnable action (unless `skipUnconfigured`)
   */
  start(workspaceId: string, options: StartWorkspaceOptions = {}): WorkspaceRun {
    if (this.closed) throw new WorkspaceClosedError();
    this.requireWorkspace(workspaceId);
    const active = this.activeRun(workspaceId);
    if (active) throw new WorkspaceBusyError(workspaceId, active.view.id, active.view.operation);
    if (options.skipUnconfigured !== true) {
      const { issues } = this.readiness(workspaceId);
      if (issues.length > 0) throw new WorkspaceNotReadyError(workspaceId, issues);
    }

    const run = this.createRun(workspaceId, 'start');
    const first = this.snapshot(run);
    this.emit(run);
    run.done = this.drive(run, () => this.driveStart(run, options));
    return first;
  }

  /**
   * Stops every running member, dependents first, then their dependencies. A member that cannot be
   * stopped is reported `failed` and the rest are still stopped. A start run in progress is
   * cancelled first (members not yet started are skipped). Returns immediately like `start`.
   *
   * @throws WorkspaceBusyError when another stop run is in progress
   */
  stop(workspaceId: string): WorkspaceRun {
    if (this.closed) throw new WorkspaceClosedError();
    this.requireWorkspace(workspaceId);
    // A stop still waiting for a start it cancelled counts as in progress as well.
    const activeStop = this.activeRun(workspaceId, 'stop');
    if (activeStop) throw new WorkspaceBusyError(workspaceId, activeStop.view.id, 'stop');
    const cancelling = this.activeRun(workspaceId, 'start');
    const run = this.createRun(workspaceId, 'stop');
    const first = this.snapshot(run);
    this.emit(run);
    if (cancelling) cancelling.cancelRequested = true;
    run.done = this.drive(run, async () => {
      if (cancelling) await cancelling.done;
      await this.driveStop(run);
    });
    return first;
  }

  /** Resolves when the run has finished orchestrating (tests and shutdown). */
  async waitForRun(runId: string): Promise<WorkspaceRun> {
    const run = this.runs.get(runId);
    if (!run) throw new WorkspaceRunNotFoundError(runId);
    await run.done;
    return this.snapshot(run);
  }

  /**
   * Feed execution state events here (the execution service's `publish`): member states in the
   * latest start runs follow their executions within the same tick, without polling.
   */
  handleExecutionEvent(event: ExecutionEvent): void {
    if (event.type !== 'state') return;
    const owner = this.executionOwners.get(event.execution.id);
    if (!owner) return;
    const member = owner.run.view.members.find((entry) => entry.memberId === owner.memberId);
    if (member) this.syncMember(owner.run, member, event.execution);
  }

  /** Cancels runs in progress and waits for them; used on backend shutdown. */
  async close(): Promise<void> {
    this.closed = true;
    const pending = [...this.runs.values()].filter((run) => run.view.status === 'in_progress');
    for (const run of pending) run.cancelRequested = true;
    await Promise.all(pending.map((run) => run.done));
  }

  // --- start ---------------------------------------------------------------------------------

  private async driveStart(run: RunInternal, options: StartWorkspaceOptions): Promise<void> {
    const members = new Map(
      this.deps.repository.listMembers(run.view.workspaceId).map((member) => [member.id, member]),
    );
    const outcomes = new Map<string, Promise<Outcome>>();
    for (const memberId of startOrder(run.graph)) {
      const record = members.get(memberId);
      if (!record) continue;
      const dependencies = dependenciesOf(run.graph, memberId);
      outcomes.set(
        memberId,
        this.startMember(
          run,
          record,
          dependencies.map((id) => outcomes.get(id) ?? Promise.resolve<Outcome>('failed')),
          options,
        ),
      );
    }
    await Promise.all(outcomes.values());
  }

  private async startMember(
    run: RunInternal,
    record: WorkspaceMemberRecord,
    dependencyOutcomes: readonly Promise<Outcome>[],
    options: StartWorkspaceOptions,
  ): Promise<Outcome> {
    const member = this.runMember(run, record.id);
    const upstream = await Promise.all(dependencyOutcomes);

    if (run.cancelRequested || upstream.includes('cancelled')) {
      this.setMember(run, member, 'skipped', reasonOf('start_cancelled'));
      return 'cancelled';
    }

    const failed = run.view.members
      .filter((entry) => entry.state === 'failed')
      .map((e) => e.memberId);
    const blockers = blockedBy(run.graph, failed).get(record.id);
    if (blockers) {
      const names = blockers.map((id) => this.runMember(run, id).projectName).join(', ');
      this.setMember(run, member, 'blocked', {
        blockedBy: blockers,
        ...reasonOf('dependency_blocked', { names }),
      });
      return 'blocked';
    }

    if (record.actionId === null) {
      this.setMember(run, member, 'skipped', reasonOf('no_start_action'));
      return 'skipped';
    }

    let execution: ExecutionRecord;
    try {
      execution = this.deps.executions.startAction(record.actionId, {
        workspaceId: run.view.workspaceId,
        ...(Object.keys(record.envOverrides).length === 0
          ? {}
          : { envOverrides: record.envOverrides }),
      });
    } catch (error) {
      const adopted =
        error instanceof DuplicateStartError
          ? this.deps.executions.get(error.activeExecutionId)
          : null;
      if (!adopted) {
        this.setMember(run, member, 'failed', { reason: errorMessage(error) });
        return 'failed';
      }
      execution = adopted;
    }
    this.executionOwners.set(execution.id, { run, memberId: record.id });
    this.setMember(run, member, 'starting', { executionId: execution.id });
    this.syncMember(run, member, execution);

    const policy = options.readiness ?? record.readiness;
    const result = await this.awaitReady(run, member, execution.id, policy, options);
    if (result === 'ready') return 'ready';
    if (result === 'cancelled') return 'cancelled';
    this.setMember(run, member, 'failed', result);
    return 'failed';
  }

  /** Resolves `ready`, `cancelled`, or the reason the dependency never became ready. */
  private async awaitReady(
    run: RunInternal,
    member: WorkspaceRunMember,
    executionId: string,
    policy: 'running' | 'succeeded',
    options: StartWorkspaceOptions,
  ): Promise<'ready' | 'cancelled' | WorkspaceRunReason> {
    const settleMs = options.settleMs ?? this.deps.settleMs ?? DEFAULT_SETTLE_MS;
    const timeoutMs =
      options.readyTimeoutMs ?? this.deps.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
    const poll = this.deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const deadline = this.now() + timeoutMs;
    let runningSince: number | null = null;

    for (;;) {
      if (run.cancelRequested) return 'cancelled';
      const record = this.deps.executions.get(executionId);
      if (!record) return reasonOf('execution_record_missing');
      this.syncMember(run, member, record);

      switch (record.state) {
        case 'succeeded':
          return 'ready';
        case 'failed':
          return exitReason(record.exitCode);
        case 'timed_out':
          return reasonOf('process_timed_out');
        case 'cancelled':
          return reasonOf('cancelled_before_ready');
        case 'running':
          if (policy === 'running') {
            runningSince ??= this.now();
            if (this.now() - runningSince >= settleMs) return 'ready';
          }
          break;
        default:
          runningSince = null;
      }

      if (this.now() >= deadline) {
        // Not running yet: do not leave a stray job that would start after its dependents gave up.
        if (record.state === 'queued' || record.state === 'starting') {
          await this.deps.executions.cancel(executionId).catch(() => undefined);
        }
        return policy === 'succeeded' && record.state === 'running'
          ? reasonOf('finish_timeout', { ms: timeoutMs })
          : reasonOf('ready_timeout', { ms: timeoutMs });
      }
      await sleep(poll);
    }
  }

  // --- stop ----------------------------------------------------------------------------------

  private async driveStop(run: RunInternal): Promise<void> {
    const members = new Map(
      this.deps.repository.listMembers(run.view.workspaceId).map((member) => [member.id, member]),
    );
    const settled = new Map<string, Promise<void>>();
    // Only strong edges (`on_ready`, `on_success`) order the stop; handler edges do not hold it up.
    const stopGraph = strongSubgraph(run.graph);
    // Reverse start order: a member's dependents are always created (and awaited) before it.
    for (const memberId of stopOrder(stopGraph)) {
      const record = members.get(memberId);
      if (!record) continue;
      const dependents = dependentsOf(stopGraph, memberId);
      settled.set(
        memberId,
        this.stopMember(
          run,
          record,
          dependents.map((id) => settled.get(id) ?? Promise.resolve()),
        ),
      );
    }
    await Promise.all(settled.values());
  }

  private async stopMember(
    run: RunInternal,
    record: WorkspaceMemberRecord,
    dependentsSettled: readonly Promise<void>[],
  ): Promise<void> {
    const member = this.runMember(run, record.id);
    await Promise.all(dependentsSettled);
    const active = record.actionId === null ? undefined : this.activeExecution(record.actionId);
    if (!active) {
      this.setMember(run, member, 'skipped', reasonOf('not_running'));
      return;
    }
    this.setMember(run, member, 'stopping', { executionId: active.id });
    try {
      const result = await this.deps.executions.cancel(active.id);
      if (result.state === 'queued' || result.state === 'starting' || result.state === 'running') {
        this.setMember(run, member, 'failed', reasonOf('still_running_after_stop'));
      } else {
        this.setMember(run, member, 'stopped', {});
      }
    } catch (error) {
      this.setMember(
        run,
        member,
        'failed',
        reasonOf('stop_failed', { detail: errorMessage(error) }),
      );
    }
  }

  // --- run bookkeeping -----------------------------------------------------------------------

  private createRun(workspaceId: string, operation: WorkspaceRunOperation): RunInternal {
    const graph = this.deps.repository.getGraph(workspaceId);
    const layerOf = new Map<string, number>();
    topologicalLayers(graph).forEach((layer, index) => {
      for (const id of layer) layerOf.set(id, index);
    });
    const now = this.now();
    const members: WorkspaceRunMember[] = this.deps.repository
      .listMembers(workspaceId)
      .map((record) => ({
        memberId: record.id,
        projectId: record.projectId,
        ...this.names(record),
        actionId: record.actionId,
        layer: layerOf.get(record.id) ?? 0,
        state: 'pending',
        executionId: null,
        blockedBy: [],
        reason: null,
        updatedAt: now,
      }));
    const run: RunInternal = {
      view: {
        id: (this.deps.newId ?? randomUUID)(),
        workspaceId,
        operation,
        status: 'in_progress',
        startedAt: now,
        finishedAt: null,
        members,
      },
      graph,
      cancelRequested: false,
      done: Promise.resolve(),
    };
    this.runs.set(run.view.id, run);
    this.trimRuns();
    return run;
  }

  /** Runs `work`, then settles the run's status; unexpected errors fail the run, never escape. */
  private async drive(run: RunInternal, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      for (const member of run.view.members) {
        if (member.state === 'pending') {
          this.setMember(run, member, 'failed', { reason: errorMessage(error) });
        }
      }
    }
    run.view.status = this.finalStatus(run);
    run.view.finishedAt = this.now();
    this.emit(run);
  }

  private finalStatus(run: RunInternal): WorkspaceRunStatus {
    const states = run.view.members.map((member) => member.state);
    if (run.cancelRequested && run.view.operation === 'start') return 'cancelled';
    const bad = states.filter((state) => state === 'failed' || state === 'blocked').length;
    if (bad === 0) return 'completed';
    return bad === states.length ? 'failed' : 'partial';
  }

  private setMember(
    run: RunInternal,
    member: WorkspaceRunMember,
    state: WorkspaceMemberState,
    patch: { executionId?: string; blockedBy?: string[] } & Partial<WorkspaceRunReason>,
  ): void {
    member.state = state;
    if (patch.executionId !== undefined) member.executionId = patch.executionId;
    if (patch.blockedBy !== undefined) member.blockedBy = patch.blockedBy;
    applyReason(member, patch);
    member.updatedAt = this.now();
    this.emit(run);
  }

  /**
   * Follows an execution's state into the member (start runs only). Decisions the orchestrator took
   * (`failed`, `blocked`, `skipped`) are final: a later cancel of the same execution cannot hide them.
   */
  private syncMember(run: RunInternal, member: WorkspaceRunMember, record: ExecutionRecord): void {
    if (member.executionId !== record.id || run.view.operation !== 'start') return;
    if (member.state === 'blocked' || member.state === 'skipped' || member.state === 'failed')
      return;
    const next = this.memberStateOf(record);
    if (next === member.state) return;
    member.state = next;
    applyReason(member, next === 'failed' ? exitReason(record.exitCode) : {});
    member.updatedAt = this.now();
    this.emit(run);
  }

  private memberStateOf(record: ExecutionRecord): WorkspaceMemberState {
    switch (record.state) {
      case 'running':
        return 'running';
      case 'succeeded':
        return 'succeeded';
      case 'failed':
      case 'timed_out':
        return 'failed';
      case 'cancelled':
        return 'stopped';
      default:
        return 'starting';
    }
  }

  private emit(run: RunInternal): void {
    try {
      this.deps.publish?.({ type: 'run', run: this.snapshot(run) });
    } catch {
      // A failing listener must never break orchestration.
    }
  }

  private snapshot(run: RunInternal): WorkspaceRun {
    return {
      ...run.view,
      members: run.view.members.map((member) => ({ ...member, blockedBy: [...member.blockedBy] })),
    };
  }

  private runMember(run: RunInternal, memberId: string): WorkspaceRunMember {
    const member = run.view.members.find((entry) => entry.memberId === memberId);
    if (!member) throw new Error(`Member ${memberId} is not part of run ${run.view.id}.`);
    return member;
  }

  private activeRun(
    workspaceId: string,
    operation?: WorkspaceRunOperation,
  ): RunInternal | undefined {
    for (const run of this.runs.values()) {
      if (
        run.view.workspaceId === workspaceId &&
        run.view.status === 'in_progress' &&
        (operation === undefined || run.view.operation === operation)
      ) {
        return run;
      }
    }
    return undefined;
  }

  private trimRuns(): void {
    const max = this.deps.maxRuns ?? DEFAULT_MAX_RUNS;
    for (const [id, run] of this.runs) {
      if (this.runs.size <= max) break;
      if (run.view.status === 'in_progress') continue;
      this.runs.delete(id);
      this.dropOwners(run);
    }
  }

  private forgetRuns(workspaceId: string): void {
    for (const [id, run] of this.runs) {
      if (run.view.workspaceId !== workspaceId) continue;
      this.runs.delete(id);
      this.dropOwners(run);
    }
  }

  private dropOwners(run: RunInternal): void {
    for (const [executionId, owner] of this.executionOwners) {
      if (owner.run === run) this.executionOwners.delete(executionId);
    }
  }

  // --- lookups -------------------------------------------------------------------------------

  private activeExecution(actionId: string): ExecutionRecord | undefined {
    for (const state of ACTIVE_STATES) {
      const found = this.deps.executions.list({ actionId, state, limit: 1 })[0];
      if (found) return found;
    }
    return undefined;
  }

  private names(member: WorkspaceMemberRecord): { projectName: string; actionName: string | null } {
    return {
      projectName: this.deps.projects.getProject(member.projectId)?.name ?? member.projectId,
      actionName:
        member.actionId === null
          ? null
          : (this.deps.projects.getAction(member.actionId)?.name ?? null),
    };
  }

  private liveStatus(
    member: WorkspaceMemberRecord,
    state: WorkspaceMemberLiveState,
    executionId: string | null,
    lastState: WorkspaceMemberStatus['lastState'],
  ): WorkspaceMemberStatus {
    return {
      memberId: member.id,
      projectId: member.projectId,
      actionId: member.actionId,
      state,
      executionId,
      lastState,
    };
  }

  /** The graph is read-only while a start/stop run orchestrates it (409 `WORKSPACE_BUSY`). */
  private assertGraphEditable(workspaceId: string): void {
    const active = this.activeRun(workspaceId);
    if (active) throw new WorkspaceBusyError(workspaceId, active.view.id, active.view.operation);
  }

  private requireWorkspace(workspaceId: string): WorkspaceRecord {
    const workspace = this.deps.repository.getWorkspace(workspaceId);
    if (!workspace) throw new WorkspaceNotFoundError(workspaceId);
    return workspace;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
