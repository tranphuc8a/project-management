import { randomUUID } from 'node:crypto';
import {
  analyzeWorkspaceGraph,
  criticalPath,
  dependenciesOf,
  dependentsOf,
  plan as planWorkspaceRun,
  startOrder,
  stopOrder,
  strongSubgraph,
  summarizeStates,
  topologicalLayers,
  type DagEdgeCondition,
  type EdgeSource,
  type GraphAnalysis,
  type GraphNodeInfo,
  type PlanNodeInfo,
  type WorkspaceGraph,
} from '@dwp/core';
import type {
  ImportWorkspaceRequest,
  WorkspaceExportFile,
  WorkspaceImportReportDto,
  WorkspacePlanDto,
  WorkspacePlanRequest,
} from '@dwp/contracts';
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
  WorkspaceRunAttemptRow,
  WorkspaceRunDetailRow,
  WorkspaceRunNodeRow,
  WorkspaceRunRow,
  WorkspaceRunsRepository,
  WorkspacesRepository,
} from '@dwp/storage';
import {
  WorkspaceMemberNotFoundError,
  WorkspaceNotFoundError,
  WorkspaceReferenceError,
} from '@dwp/storage';
import type { ExecutionEvent } from '../executions/service';
import {
  WorkspaceBusyError,
  WorkspaceClosedError,
  WorkspaceNodeActionInvalidError,
  WorkspaceNotReadyError,
  WorkspaceRunMemberNotFoundError,
  WorkspaceRunNotFoundError,
  WorkspaceRunNotRetryableError,
} from './errors';
import { buildExport, planImport } from './portable';
import { applyReason, errorMessage, reasonOf } from './reasons';
import { RunScheduler, type CarriedNode, type NodeSpec, type SchedulerOptions } from './scheduler';
import type {
  CancelWorkspaceRunOptions,
  ListWorkspaceRunsOptions,
  RunWorkspaceMemberOptions,
  StartWorkspaceOptions,
  StopWorkspaceMemberOptions,
  WorkspaceAdHocExecution,
  WorkspaceDeltaEvent,
  WorkspaceEvent,
  WorkspaceGraphValidation,
  WorkspaceGraphView,
  WorkspaceMemberLive,
  WorkspaceMemberLiveState,
  WorkspaceMemberReadinessReport,
  WorkspaceMemberState,
  WorkspaceMemberStatus,
  WorkspaceNodeAction,
  WorkspaceNodeDetail,
  WorkspaceReadiness,
  WorkspaceReadinessIssue,
  WorkspaceRetryMode,
  WorkspaceRun,
  WorkspaceRunAttempt,
  WorkspaceRunHeader,
  WorkspaceRunMember,
  WorkspaceRunOperation,
  WorkspaceRunReason,
  WorkspaceRunReasonCode,
  WorkspaceRunScope,
  WorkspaceRunScopeRequest,
  WorkspaceStatus,
} from './types';

/** How long an execution must stay `running` before dependents may start. */
export const DEFAULT_SETTLE_MS = 300;
/** How long to wait for one dependency to become ready before giving up on it. */
export const DEFAULT_READY_TIMEOUT_MS = 120_000;
/** Base of the scheduler's safety re-check (it backs off to 5 s; events drive the run). */
const DEFAULT_POLL_INTERVAL_MS = 500;
/** Finished runs kept in memory (oldest dropped first). */
const DEFAULT_MAX_RUNS = 50;
/** Retention of the stored history (`docs/design/15-workspace-dag.md`, 2.6). */
const DEFAULT_RETAIN_RUNS = 100;
const DEFAULT_RETAIN_DAYS = 90;
/** Changes of a run reach the database in batches of at most this interval. */
const DEFAULT_FLUSH_MS = 250;
/** Live member changes are announced in batches of this interval. */
const DEFAULT_LIVE_BATCH_MS = 100;
const AD_HOC_KEPT = 10;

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

/** Written to the audit trail when a member's outcome is set by hand. */
export interface WorkspaceAuditEntry {
  type: 'workspace.node.mark_success' | 'workspace.node.skip';
  workspaceId: string;
  runId: string;
  memberId: string;
  reason: string | null;
}

export interface WorkspacesServiceDeps {
  repository: WorkspacesRepository;
  projects: ProjectsRepository;
  executions: WorkspaceExecutionPort;
  /** Stores runs (history survives restarts); without it runs live in memory only. */
  runs?: WorkspaceRunsRepository;
  /** Receives every change of a run as a complete snapshot (forwarded to realtime). Must not throw. */
  publish?: (event: WorkspaceEvent) => void;
  /** Receives the fine-grained changes (one member, the run header, live members). */
  publishDelta?: (event: WorkspaceDeltaEvent) => void;
  /** Records `mark_success` and `skip` in the audit trail. */
  audit?: (entry: WorkspaceAuditEntry) => void;
  settleMs?: number;
  readyTimeoutMs?: number;
  /** Base of the safety re-check of executions that are starting. Default 500 ms. */
  pollIntervalMs?: number;
  /** Finished runs kept in memory (oldest dropped first). Default 50. */
  maxRuns?: number;
  /** Stored runs kept per workspace (default 100) and for how long (default 90 days). */
  retention?: { maxRuns?: number; maxAgeMs?: number };
  flushMs?: number;
  liveBatchMs?: number;
  newId?: () => string;
  now?: () => number;
  random?: () => number;
}

/** What a run was made of, saved with it: names and policy of the members, never env values. */
interface RunGraphSnapshot {
  members: {
    memberId: string;
    projectId: string;
    projectName: string;
    actionId: string | null;
    actionName: string | null;
    layer: number;
    label: string | null;
    readiness: 'running' | 'succeeded';
    timeoutMs: number | null;
    retry: unknown;
    onError: 'fail' | 'continue';
    enabled: boolean;
  }[];
  dependencies: { memberId: string; dependsOnMemberId: string; condition: DagEdgeCondition }[];
}

/** How a run was configured: the effective values, so "retry" can start the same way. */
interface RunOptionsSnapshot {
  settleMs: number;
  readyTimeoutMs: number;
  readiness?: 'running' | 'succeeded';
  skipUnconfigured?: boolean;
  maxConcurrency: number | null;
  failurePolicy: 'continue' | 'fail_fast';
}

interface RunInternal {
  view: WorkspaceRun;
  /** The whole workspace graph when the run started. */
  graph: WorkspaceGraph;
  /** Start runs only: the engine. */
  scheduler: RunScheduler | null;
  /** Stop runs: resolves when the run finished. */
  stopDone: Promise<void>;
  snapshotGraph: RunGraphSnapshot;
  options: RunOptionsSnapshot;
  dirtyMembers: Set<string>;
  dirtyHeader: boolean;
  flushTimer: ReturnType<typeof setTimeout> | undefined;
}

interface ScopeInfo {
  ids: ReadonlySet<string>;
  dto: WorkspaceRunScope | null;
}

const ACTIVE_STATES = ['queued', 'starting', 'running'] as const;

function newMember(
  record: WorkspaceMemberRecord,
  names: { projectName: string; actionName: string | null },
  layer: number,
  now: number,
): WorkspaceRunMember {
  return {
    memberId: record.id,
    projectId: record.projectId,
    ...names,
    actionId: record.actionId,
    layer,
    state: 'pending',
    executionId: null,
    blockedBy: [],
    reason: null,
    attempt: 0,
    maxAttempts: 1,
    nextRetryAt: null,
    startedAt: null,
    endedAt: null,
    tolerated: false,
    overridden: false,
    updatedAt: now,
  };
}

function copyMember(member: WorkspaceRunMember): WorkspaceRunMember {
  return {
    ...member,
    blockedBy: [...member.blockedBy],
    ...(member.reasonParams ? { reasonParams: { ...member.reasonParams } } : {}),
  };
}

/**
 * Starts and stops groups of projects in dependency order (US6) and keeps their history.
 *
 * `start` returns at once with a run id; progress arrives through `publish`/`publishDelta` and
 * `getRun`. A start run is driven by a `RunScheduler`: each member waits only for the edges
 * into it, so independent chains do not hold each other back, and a dependency always starts
 * (and becomes ready) before its dependents. Runs are saved in the database (when a repository
 * is given) so they survive a restart; a run still in progress then is closed as interrupted.
 */
export class WorkspacesService {
  private readonly deps: WorkspacesServiceDeps;
  private readonly runs = new Map<string, RunInternal>();
  /** executionId -> member of the start run that owns it (followed even after the run ended). */
  private readonly executionOwners = new Map<string, { run: RunInternal; memberId: string }>();
  /** memberId -> executions started from "run another action" on it. */
  private readonly adHoc = new Map<string, WorkspaceAdHocExecution[]>();
  /** Members whose live state changed and was not announced yet: memberId -> workspaceId. */
  private readonly liveDirty = new Map<string, string>();
  private liveTimer: ReturnType<typeof setTimeout> | undefined;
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

  // --- plan (dry-run) -------------------------------------------------------------------------

  /**
   * What a start (or stop) would do, from the stored graph and the durations of past executions;
   * nothing is started or written (`docs/design/15`, 2.5.6).
   * @throws WorkspaceMemberNotFoundError when the scope names a member that is not in the workspace
   */
  plan(workspaceId: string, request: WorkspacePlanRequest = {}): WorkspacePlanDto {
    const workspace = this.requireWorkspace(workspaceId);
    const operation = request.operation ?? 'start';
    const records = new Map(
      this.deps.repository.listMembers(workspaceId).map((member) => [member.id, member]),
    );
    const graph = this.deps.repository.getGraph(workspaceId);
    for (const id of request.scope?.memberIds ?? []) {
      if (!records.has(id)) throw new WorkspaceMemberNotFoundError(id);
    }
    const nodes: PlanNodeInfo[] = graph.members.map((id) => {
      const member = records.get(id) as WorkspaceMemberRecord;
      const action =
        member.actionId === null ? null : this.deps.projects.getAction(member.actionId);
      return {
        id,
        actionId: action ? member.actionId : null,
        readiness: member.readiness,
        enabled: member.enabled,
        hasAction: action !== null,
        retryMaxAttempts: member.retry?.maxAttempts ?? null,
        actionMaxAttempts: action?.maxAttempts ?? null,
      };
    });
    const history = new Map<string, number[]>();
    if (operation === 'start') {
      for (const node of nodes) {
        if (node.actionId === null || history.has(node.actionId)) continue;
        const durations = this.deps.executions
          .list({ actionId: node.actionId, state: 'succeeded', limit: 20 })
          .map((record) => record.durationMs)
          .filter((value): value is number => value !== null);
        history.set(node.actionId, durations);
      }
    }
    const settings = {
      maxConcurrency:
        request.maxConcurrency === undefined ? workspace.maxConcurrency : request.maxConcurrency,
      failurePolicy: request.failurePolicy ?? workspace.failurePolicy,
    };
    const result = planWorkspaceRun(
      { members: nodes, dependencies: graph.dependencies },
      settings,
      request.scope ?? null,
      history,
      operation,
    );
    return {
      workspaceId,
      operation,
      graphRevision: workspace.graphRevision,
      steps: result.steps,
      waves: result.waves,
      skipped: result.skipped,
      warnings: result.warnings,
      criticalPath: result.criticalPath,
      estimatedMs: result.estimatedMs,
      unknownEstimates: result.unknownEstimates,
      maxConcurrency: settings.maxConcurrency,
      failurePolicy: settings.failurePolicy,
    };
  }

  // --- export / import (one workspace, JSON) --------------------------------------------------

  /** The graph configuration as a portable file: no history, no environment values. */
  exportWorkspace(workspaceId: string): WorkspaceExportFile {
    const detail = this.deps.repository.getDetail(workspaceId);
    if (!detail) throw new WorkspaceNotFoundError(workspaceId);
    return buildExport(
      detail,
      {
        project: (id) => {
          const project = this.deps.projects.getProject(id);
          return project ? { name: project.name, path: project.path } : null;
        },
        actionName: (id) => this.deps.projects.getAction(id)?.name ?? null,
      },
      this.now(),
    );
  }

  /** Reads a file against this machine and reports what would happen; nothing is written. */
  checkImport(request: Pick<ImportWorkspaceRequest, 'file' | 'name' | 'resolutions'>): {
    report: WorkspaceImportReportDto;
    create: ReturnType<typeof planImport>['create'];
  } {
    return planImport({
      file: request.file,
      name: request.name,
      resolutions: request.resolutions,
      projects: this.deps.projects.listProjects(),
      getProject: (id) => this.deps.projects.getProject(id),
      actionsOf: (projectId) => this.deps.projects.listActions(projectId),
      existingNames: this.deps.repository.listWorkspaces().map((workspace) => workspace.name),
    });
  }

  /**
   * Creates a NEW workspace from the file (never touches an existing one). The report comes back
   * with `canApply: false` and nothing is created while a problem is left; the workspace is not
   * left half made if saving its graph fails.
   */
  importWorkspace(
    request: Pick<ImportWorkspaceRequest, 'file' | 'name' | 'resolutions'>,
  ):
    | { created: WorkspaceDetailRecord; report: WorkspaceImportReportDto }
    | { created: null; report: WorkspaceImportReportDto } {
    const { report, create } = this.checkImport(request);
    if (!create) return { created: null, report };
    const workspace = this.deps.repository.createWorkspace({
      name: create.name,
      description: create.description,
      maxConcurrency: create.maxConcurrency,
      failurePolicy: create.failurePolicy,
    });
    try {
      const created = this.deps.repository.replaceGraph(workspace.id, create.graph);
      return { created, report };
    } catch (error) {
      this.deps.repository.deleteWorkspace(workspace.id);
      throw error;
    }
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
        const live = this.liveOf(member);
        return {
          memberId: member.id,
          projectId: member.projectId,
          actionId: member.actionId,
          state: live.state,
          executionId: live.executionId,
          lastState: live.lastState,
        };
      });
    return { workspaceId, members, activeRunId: this.activeRun(workspaceId)?.view.id ?? null };
  }

  // --- runs ----------------------------------------------------------------------------------

  /** A run of the workspace: from memory while it is there, else from the stored history. */
  getRun(runId: string): WorkspaceRun {
    const run = this.runs.get(runId);
    if (run) return this.snapshot(run);
    const stored = this.deps.runs?.getRun(runId);
    if (!stored) throw new WorkspaceRunNotFoundError(runId);
    return this.hydrate(stored);
  }

  /** Runs of a workspace, newest first (memory and history merged, at most `limit`, default 50). */
  listRuns(
    workspaceId: string,
    filter?: WorkspaceRunOperation | ListWorkspaceRunsOptions,
  ): WorkspaceRun[] {
    const options: ListWorkspaceRunsOptions =
      typeof filter === 'string' ? { operation: filter } : (filter ?? {});
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const entries: { startedAt: number; read: () => WorkspaceRun | null }[] = [];
    for (const run of [...this.runs.values()].reverse()) {
      const { view } = run;
      if (view.workspaceId !== workspaceId) continue;
      if (options.operation !== undefined && view.operation !== options.operation) continue;
      if (options.status !== undefined && view.status !== options.status) continue;
      if (options.before !== undefined && view.startedAt >= options.before) continue;
      entries.push({ startedAt: view.startedAt, read: () => this.snapshot(run) });
    }
    for (const row of this.deps.runs?.listRuns(workspaceId, { ...options, limit }) ?? []) {
      if (this.runs.has(row.id)) continue;
      entries.push({
        startedAt: row.startedAt,
        read: () => {
          const detail = this.deps.runs?.getRun(row.id);
          return detail ? this.hydrate(detail) : null;
        },
      });
    }
    entries.sort((a, b) => b.startedAt - a.startedAt);
    const result: WorkspaceRun[] = [];
    for (const entry of entries) {
      if (result.length >= limit) break;
      const run = entry.read();
      if (run) result.push(run);
    }
    return result;
  }

  latestRun(workspaceId: string, operation?: WorkspaceRunOperation): WorkspaceRun | null {
    return this.listRuns(workspaceId, { ...(operation ? { operation } : {}), limit: 1 })[0] ?? null;
  }

  /**
   * Starts every member in dependency order. Returns immediately with the new run (all members
   * `pending`); follow it through `publish`/`publishDelta`/`getRun`.
   *
   * A member starts as soon as every edge into it is satisfied (`docs/design/15`, 2.2); one that
   * fails (after its retries) blocks the members that need it, independent members carry on and
   * nothing already running is rolled back. A member whose action is already running is adopted
   * instead of started twice. `scope` limits the run to some members.
   *
   * @throws WorkspaceBusyError when a start/stop run is in progress for this workspace
   * @throws WorkspaceNotReadyError when a member has no runnable action (unless `skipUnconfigured`)
   */
  start(workspaceId: string, options: StartWorkspaceOptions = {}): WorkspaceRun {
    return this.launch(
      workspaceId,
      options,
      (graph) => this.resolveScope(graph, options.scope),
      null,
    );
  }

  /**
   * Stops every running member, dependents first, then their dependencies. A member that cannot be
   * stopped is reported `failed` and the rest are still stopped. A start run in progress is
   * cancelled first (members not yet started are skipped). Returns immediately like `start`.
   * With `scope` only those members are stopped (and what depends on them, if asked).
   *
   * @throws WorkspaceBusyError when another stop run is in progress
   */
  stop(
    workspaceId: string,
    options: { scope?: WorkspaceRunScopeRequest | undefined } = {},
  ): WorkspaceRun {
    if (this.closed) throw new WorkspaceClosedError();
    const workspace = this.requireWorkspace(workspaceId);
    // A stop still waiting for a start it cancelled counts as in progress as well.
    const activeStop = this.activeRun(workspaceId, 'stop');
    if (activeStop) throw new WorkspaceBusyError(workspaceId, activeStop.view.id, 'stop');
    const graph = this.deps.repository.getGraph(workspaceId);
    const scope = this.resolveScope(graph, options.scope, strongSubgraph(graph));
    const cancelling = this.activeRun(workspaceId, 'start');
    const run = this.createRun(workspace, graph, 'stop', scope, null);
    const first = this.snapshot(run);
    this.announceCreated(run);
    if (cancelling?.scheduler) void cancelling.scheduler.cancel(false);
    run.stopDone = this.drive(run, async () => {
      if (cancelling) await this.doneOf(cancelling);
      await this.driveStop(run);
    });
    return first;
  }

  /**
   * Cancels what a start run has not started yet (waiting members are skipped); members already
   * running stay unless `stopStarted`. A finished run is returned unchanged.
   */
  async cancelRun(runId: string, options: CancelWorkspaceRunOptions = {}): Promise<WorkspaceRun> {
    const run = this.runs.get(runId);
    if (!run) return this.getRun(runId);
    if (run.scheduler) await run.scheduler.cancel(options.stopStarted === true);
    return this.snapshot(run);
  }

  /**
   * Continues a finished start run as a new one (`resumeOf`):
   *  - `failed`: what succeeded (and still runs) is kept, everything else is run again;
   *  - `branch`: the chosen members and what depends on them (unless it succeeded) run again;
   *  - `all`: the same members, all of them again.
   * @throws WorkspaceBusyError when the workspace has a run in progress (this one included)
   */
  retryRun(
    runId: string,
    request: { mode: WorkspaceRetryMode; memberIds?: readonly string[] },
  ): WorkspaceRun {
    const source = this.getRun(runId);
    if (source.operation !== 'start') throw new WorkspaceRunNotRetryableError(runId);
    const stored = this.runOptionsOf(runId);
    const options: StartWorkspaceOptions = {
      settleMs: stored.settleMs,
      readyTimeoutMs: stored.readyTimeoutMs,
      ...(stored.readiness ? { readiness: stored.readiness } : {}),
      skipUnconfigured: true,
      maxConcurrency: stored.maxConcurrency,
      failurePolicy: stored.failurePolicy,
    };
    const sourceIds = new Set(source.members.map((member) => member.memberId));
    const resume = { runId, carry: new Map<string, CarriedNode>() };

    if (request.mode === 'branch') {
      const selected = request.memberIds ?? [];
      for (const id of selected) {
        if (!sourceIds.has(id)) throw new WorkspaceRunMemberNotFoundError(id);
      }
      return this.launch(
        source.workspaceId,
        options,
        (graph) => {
          const ids = new Set(selected);
          const state = new Map(source.members.map((member) => [member.memberId, member.state]));
          for (const id of selected) {
            for (const dependent of dependentsOf(graph, id, { transitive: true })) {
              if (sourceIds.has(dependent) && state.get(dependent) !== 'succeeded')
                ids.add(dependent);
            }
          }
          return {
            ids,
            dto: { memberIds: [...selected], withDependencies: false, withDependents: true },
          };
        },
        resume,
      );
    }

    if (request.mode === 'failed') {
      const now = this.now();
      for (const member of source.members) {
        const live =
          member.state === 'running' && member.executionId
            ? this.deps.executions.get(member.executionId)
            : null;
        if (member.state !== 'succeeded' && live?.state !== 'running') continue;
        resume.carry.set(member.memberId, {
          member: {
            state: member.state,
            executionId: member.executionId,
            attempt: member.attempt,
            startedAt: member.startedAt,
            endedAt: member.endedAt,
            overridden: member.overridden,
            updatedAt: now,
          },
          attempts: this.attemptsOf(runId, member.memberId),
        });
      }
    }
    return this.launch(
      source.workspaceId,
      options,
      () => ({ ids: sourceIds, dto: source.scope }),
      resume,
    );
  }

  /**
   * A manual action on one member of a start run (`docs/design/15`, 3.3). A finished run takes up
   * orchestrating again (nothing else may be running then). `skip` and `mark_success` go to the
   * audit trail with the optional `reason`.
   * @throws WorkspaceNodeActionInvalidError when the member's state does not allow the action
   */
  nodeAction(
    runId: string,
    memberId: string,
    action: WorkspaceNodeAction,
    reason?: string,
  ): WorkspaceRunMember {
    if (this.closed) throw new WorkspaceClosedError();
    const run = this.runs.get(runId);
    if (!run?.scheduler) {
      // A stop run, or a run that only exists in the history: nothing can be done to it any more.
      const known = this.getRun(runId);
      const member = known.members.find((entry) => entry.memberId === memberId);
      if (!member) throw new WorkspaceRunMemberNotFoundError(memberId);
      throw new WorkspaceNodeActionInvalidError(runId, memberId, action, member.state, []);
    }
    if (run.scheduler.isFinished) {
      const active = this.activeRun(run.view.workspaceId);
      if (active)
        throw new WorkspaceBusyError(run.view.workspaceId, active.view.id, active.view.operation);
    }
    const member = run.scheduler.perform(memberId, action);
    if (action === 'skip' || action === 'mark_success') {
      try {
        this.deps.audit?.({
          type: action === 'skip' ? 'workspace.node.skip' : 'workspace.node.mark_success',
          workspaceId: run.view.workspaceId,
          runId,
          memberId,
          reason: reason ?? null,
        });
      } catch {
        // The trail must not undo what was done.
      }
    }
    return copyMember(member);
  }

  /** One member of a run with its attempts, and the actions run ad hoc on it. */
  getNode(runId: string, memberId: string): WorkspaceNodeDetail {
    const run = this.getRun(runId);
    const member = run.members.find((entry) => entry.memberId === memberId);
    if (!member) throw new WorkspaceRunMemberNotFoundError(memberId);
    return {
      runId,
      member,
      attempts: this.attemptsOf(runId, memberId),
      adHoc: (this.adHoc.get(memberId) ?? []).map((entry) => ({
        ...entry,
        state: this.deps.executions.get(entry.executionId)?.state ?? entry.state,
      })),
    };
  }

  /**
   * "Run this node": a start run limited to the member (and what it needs / what needs it, if
   * asked); or, with `actionId`, another saved action of its project started ad hoc (no run).
   */
  runMember(
    workspaceId: string,
    memberId: string,
    options: RunWorkspaceMemberOptions = {},
  ): { run: WorkspaceRun | null; adHoc: WorkspaceAdHocExecution | null } {
    if (this.closed) throw new WorkspaceClosedError();
    this.requireWorkspace(workspaceId);
    const member = this.deps.repository.getMember(memberId);
    if (!member || member.workspaceId !== workspaceId)
      throw new WorkspaceMemberNotFoundError(memberId);
    if (options.actionId !== undefined) {
      const action = this.deps.projects.getAction(options.actionId);
      if (!action || action.projectId !== member.projectId) {
        throw new WorkspaceReferenceError(
          'The action does not belong to the member project.',
          member.projectId,
          options.actionId,
        );
      }
      const execution = this.deps.executions.startAction(action.id, {
        workspaceId,
        ...(Object.keys(member.envOverrides).length === 0
          ? {}
          : { envOverrides: member.envOverrides }),
      });
      const entry: WorkspaceAdHocExecution = {
        executionId: execution.id,
        actionId: action.id,
        actionName: action.name,
        state: execution.state,
        startedAt: this.now(),
      };
      this.adHoc.set(memberId, [entry, ...(this.adHoc.get(memberId) ?? [])].slice(0, AD_HOC_KEPT));
      return { run: null, adHoc: entry };
    }
    const run = this.launch(
      workspaceId,
      {},
      (graph) =>
        this.resolveScope(graph, {
          memberIds: [memberId],
          withDependencies: options.withDependencies,
          withDependents: options.withDependents,
        }),
      null,
    );
    return { run, adHoc: null };
  }

  /** Stops one member; by default what depends on it is stopped first. */
  stopMember(
    workspaceId: string,
    memberId: string,
    options: StopWorkspaceMemberOptions = {},
  ): WorkspaceRun {
    return this.stop(workspaceId, {
      scope: { memberIds: [memberId], withDependents: options.cascade !== false },
    });
  }

  /** Resolves when the run has finished orchestrating (tests and shutdown). */
  async waitForRun(runId: string): Promise<WorkspaceRun> {
    const run = this.runs.get(runId);
    if (!run) throw new WorkspaceRunNotFoundError(runId);
    await this.doneOf(run);
    return this.snapshot(run);
  }

  /**
   * Feed execution state events here (the execution service's `publish`): member states in the
   * latest start runs follow their executions within the same tick, without polling; members of
   * workspaces whose action runs outside a run get a (batched) live update.
   */
  handleExecutionEvent(event: ExecutionEvent): void {
    if (event.type !== 'state' || this.closed) return;
    const owner = this.executionOwners.get(event.execution.id);
    if (owner) owner.run.scheduler?.onExecution(owner.memberId, event.execution);
    if (!owner || owner.run.view.status !== 'in_progress') this.noteLive(event.execution);
  }

  /**
   * Closes the runs a previous process left in progress (the backend restarted): they end `failed`
   * and their unfinished members carry `reasonCode: 'interrupted'`. Call once at startup.
   * @returns the number of runs closed
   */
  recoverOnStartup(): number {
    try {
      return this.deps.runs?.interruptActiveRuns(this.now()).length ?? 0;
    } catch {
      return 0;
    }
  }

  /** Cancels runs in progress and waits for them; used on backend shutdown. */
  async close(): Promise<void> {
    this.closed = true;
    const pending = [...this.runs.values()].filter((run) => run.view.status === 'in_progress');
    await Promise.all(
      pending.map(async (run) => {
        await run.scheduler?.cancel(false);
        await this.doneOf(run);
      }),
    );
    for (const run of this.runs.values()) {
      run.scheduler?.dispose();
      this.flushRun(run, false);
    }
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveTimer = undefined;
    this.liveDirty.clear();
  }

  // --- start ---------------------------------------------------------------------------------

  private launch(
    workspaceId: string,
    options: StartWorkspaceOptions,
    scopeOf: (graph: WorkspaceGraph) => ScopeInfo | null,
    resume: { runId: string; carry: Map<string, CarriedNode> } | null,
  ): WorkspaceRun {
    if (this.closed) throw new WorkspaceClosedError();
    const workspace = this.requireWorkspace(workspaceId);
    const active = this.activeRun(workspaceId);
    if (active) throw new WorkspaceBusyError(workspaceId, active.view.id, active.view.operation);
    const graph = this.deps.repository.getGraph(workspaceId);
    const scope = scopeOf(graph);
    if (options.skipUnconfigured !== true) {
      const disabled = new Set(
        this.deps.repository
          .listMembers(workspaceId)
          .filter((member) => !member.enabled)
          .map((member) => member.id),
      );
      const issues = this.readiness(workspaceId).issues.filter(
        (issue) => (!scope || scope.ids.has(issue.memberId)) && !disabled.has(issue.memberId),
      );
      if (issues.length > 0) throw new WorkspaceNotReadyError(workspaceId, issues);
    }

    const run = this.createRun(workspace, graph, 'start', scope, { options, resume });
    const first = this.snapshot(run);
    this.announceCreated(run);
    // The first snapshot goes out before any member changes, and a stop issued in the same tick
    // finds the run still waiting to begin.
    const { scheduler } = run;
    queueMicrotask(() => scheduler?.begin());
    return first;
  }

  /** The members of a scoped run: the requested ones plus, if asked, what they need / what needs them. */
  private resolveScope(
    graph: WorkspaceGraph,
    request: WorkspaceRunScopeRequest | undefined,
    closure: WorkspaceGraph = graph,
  ): ScopeInfo | null {
    if (!request) return null;
    const known = new Set(graph.members);
    for (const id of request.memberIds) {
      if (!known.has(id)) throw new WorkspaceMemberNotFoundError(id);
    }
    const ids = new Set(request.memberIds);
    for (const id of request.memberIds) {
      if (request.withDependencies) {
        for (const other of dependenciesOf(closure, id, { transitive: true })) ids.add(other);
      }
      if (request.withDependents) {
        for (const other of dependentsOf(closure, id, { transitive: true })) ids.add(other);
      }
    }
    return {
      ids,
      dto: {
        memberIds: [...request.memberIds],
        withDependencies: request.withDependencies === true,
        withDependents: request.withDependents === true,
      },
    };
  }

  /** Where the scheduler reads and writes the outside world for one run. */
  private portsFor(run: RunInternal): ConstructorParameters<typeof RunScheduler>[0]['ports'] {
    const { workspaceId } = run.view;
    const names = new Map(run.view.members.map((member) => [member.memberId, member.projectName]));
    const envOf = new Map<string, Record<string, string>>();
    return {
      now: () => this.now(),
      random: () => (this.deps.random ?? Math.random)(),
      startAction: (spec: NodeSpec) => {
        let envOverrides = envOf.get(spec.memberId);
        if (!envOverrides) {
          envOverrides = spec.envOverrides;
          envOf.set(spec.memberId, envOverrides);
        }
        return this.deps.executions.startAction(spec.actionId as string, {
          workspaceId,
          ...(Object.keys(envOverrides).length === 0 ? {} : { envOverrides }),
        });
      },
      getExecution: (id) => this.deps.executions.get(id),
      cancelExecution: (id) => this.deps.executions.cancel(id),
      liveSource: (memberId) => this.liveSourceOf(memberId),
      nameOf: (id) => names.get(id) ?? this.memberName(id),
      track: (executionId, memberId) => this.executionOwners.set(executionId, { run, memberId }),
      changed: ({ members, header }) => this.notifyChange(run, members, header),
      finished: () => this.onRunFinished(run),
    };
  }

  /** A member outside a scoped run, as an edge source: judged once from its live execution. */
  private liveSourceOf(memberId: string): EdgeSource {
    const member = this.deps.repository.getMember(memberId);
    if (!member) return { state: 'stopped', ready: false, tolerated: false };
    if (!member.enabled || member.actionId === null) {
      return { state: 'skipped', ready: false, tolerated: false };
    }
    const record =
      this.activeExecution(member.actionId) ??
      this.deps.executions.list({ actionId: member.actionId, limit: 1 })[0];
    switch (record?.state) {
      case 'running':
        return { state: 'running', ready: true, tolerated: false };
      case 'succeeded':
        return { state: 'succeeded', ready: true, tolerated: false };
      case 'failed':
      case 'timed_out':
        return { state: 'failed', ready: false, tolerated: member.onError === 'continue' };
      default:
        return { state: 'stopped', ready: false, tolerated: false };
    }
  }

  // --- stop ----------------------------------------------------------------------------------

  private async driveStop(run: RunInternal): Promise<void> {
    const inRun = new Set(run.view.members.map((member) => member.memberId));
    const members = new Map(
      this.deps.repository.listMembers(run.view.workspaceId).map((member) => [member.id, member]),
    );
    const settled = new Map<string, Promise<void>>();
    // Only strong edges (`on_ready`, `on_success`) order the stop; handler edges do not hold it up.
    const stopGraph = strongSubgraph(run.graph);
    // Reverse start order: a member's dependents are always created (and awaited) before it.
    for (const memberId of stopOrder(stopGraph)) {
      const record = members.get(memberId);
      if (!record || !inRun.has(memberId)) continue;
      const dependents = dependentsOf(stopGraph, memberId).filter((id) => inRun.has(id));
      settled.set(
        memberId,
        this.stopMember_(
          run,
          record,
          dependents.map((id) => settled.get(id) ?? Promise.resolve()),
        ),
      );
    }
    await Promise.all(settled.values());
  }

  private async stopMember_(
    run: RunInternal,
    record: WorkspaceMemberRecord,
    dependentsSettled: readonly Promise<void>[],
  ): Promise<void> {
    const member = this.runMemberOf(run, record.id);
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

  private createRun(
    workspace: WorkspaceRecord,
    graph: WorkspaceGraph,
    operation: WorkspaceRunOperation,
    scope: ScopeInfo | null,
    start: {
      options: StartWorkspaceOptions;
      resume: { runId: string; carry: Map<string, CarriedNode> } | null;
    } | null,
  ): RunInternal {
    const workspaceId = workspace.id;
    const layerOf = new Map<string, number>();
    topologicalLayers(graph).forEach((layer, index) => {
      for (const id of layer) layerOf.set(id, index);
    });
    const now = this.now();
    const records = this.deps.repository
      .listMembers(workspaceId)
      .filter((record) => !scope || scope.ids.has(record.id));
    const members = records.map((record) =>
      newMember(record, this.names(record), layerOf.get(record.id) ?? 0, now),
    );
    const options = start?.options ?? {};
    const runOptions: RunOptionsSnapshot = {
      settleMs: options.settleMs ?? this.deps.settleMs ?? DEFAULT_SETTLE_MS,
      readyTimeoutMs:
        options.readyTimeoutMs ?? this.deps.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS,
      ...(options.readiness ? { readiness: options.readiness } : {}),
      ...(options.skipUnconfigured ? { skipUnconfigured: true } : {}),
      maxConcurrency:
        options.maxConcurrency !== undefined ? options.maxConcurrency : workspace.maxConcurrency,
      failurePolicy: options.failurePolicy ?? workspace.failurePolicy,
    };
    const view: WorkspaceRun = {
      id: (this.deps.newId ?? randomUUID)(),
      workspaceId,
      operation,
      status: 'in_progress',
      startedAt: now,
      finishedAt: null,
      scope: scope?.dto ?? null,
      resumeOf: start?.resume?.runId ?? null,
      summary: summarizeStates(members),
      failurePolicy: runOptions.failurePolicy,
      maxConcurrency: runOptions.maxConcurrency,
      graphRevision: workspace.graphRevision,
      members,
    };
    const run: RunInternal = {
      view,
      graph,
      scheduler: null,
      stopDone: Promise.resolve(),
      snapshotGraph: this.graphSnapshot(records, graph, layerOf),
      options: runOptions,
      dirtyMembers: new Set(),
      dirtyHeader: true,
      flushTimer: undefined,
    };
    if (start) {
      const specs = new Map<string, NodeSpec>(
        records.map((record) => [
          record.id,
          {
            memberId: record.id,
            actionId: record.actionId,
            envOverrides: record.envOverrides,
            readiness: options.readiness ?? record.readiness,
            policy: {
              timeoutMs: record.timeoutMs,
              retry: record.retry,
              onError: record.onError,
              enabled: record.enabled,
            },
          },
        ]),
      );
      const schedulerOptions: SchedulerOptions = {
        settleMs: runOptions.settleMs,
        readyTimeoutMs: runOptions.readyTimeoutMs,
        maxConcurrency: runOptions.maxConcurrency,
        failurePolicy: runOptions.failurePolicy,
        recheckMs: this.deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
      };
      run.scheduler = new RunScheduler({
        view,
        graph,
        specs,
        options: schedulerOptions,
        ports: this.portsFor(run),
        ...(start.resume ? { carry: start.resume.carry } : {}),
      });
    }
    this.runs.set(view.id, run);
    this.trimRuns();
    return run;
  }

  private graphSnapshot(
    records: readonly WorkspaceMemberRecord[],
    graph: WorkspaceGraph,
    layerOf: ReadonlyMap<string, number>,
  ): RunGraphSnapshot {
    const ids = new Set(records.map((record) => record.id));
    return {
      members: records.map((record) => ({
        memberId: record.id,
        projectId: record.projectId,
        ...this.names(record),
        actionId: record.actionId,
        layer: layerOf.get(record.id) ?? 0,
        label: record.label,
        readiness: record.readiness,
        timeoutMs: record.timeoutMs,
        retry: record.retry,
        onError: record.onError,
        enabled: record.enabled,
      })),
      dependencies: graph.dependencies
        .filter((edge) => ids.has(edge.memberId) && ids.has(edge.dependsOnMemberId))
        .map((edge) => ({
          memberId: edge.memberId,
          dependsOnMemberId: edge.dependsOnMemberId,
          condition: edge.condition ?? 'on_ready',
        })),
    };
  }

  /** The run exists: store it, announce its first snapshot and its header. */
  private announceCreated(run: RunInternal): void {
    this.flushRun(run, true);
    this.publishSnapshot(run);
    this.publishHeader(run);
  }

  /** Runs `work` (stop runs), then settles the run's status; unexpected errors fail the run. */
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
    const states = run.view.members.map((member) => member.state);
    const bad = states.filter((state) => state === 'failed' || state === 'blocked').length;
    run.view.status = bad === 0 ? 'completed' : bad === states.length ? 'failed' : 'partial';
    run.view.finishedAt = this.now();
    this.notifyChange(run, [], true);
    this.onRunFinished(run);
  }

  private onRunFinished(run: RunInternal): void {
    this.flushRun(run, true);
    try {
      this.deps.runs?.prune(run.view.workspaceId, {
        maxRuns: this.deps.retention?.maxRuns ?? DEFAULT_RETAIN_RUNS,
        olderThan: this.now() - (this.deps.retention?.maxAgeMs ?? DEFAULT_RETAIN_DAYS * 86_400_000),
      });
    } catch {
      // Housekeeping only.
    }
  }

  /** Stop runs: sets the member's state and announces it. */
  private setMember(
    run: RunInternal,
    member: WorkspaceRunMember,
    state: WorkspaceMemberState,
    patch: { executionId?: string; blockedBy?: string[] } & Partial<WorkspaceRunReason>,
  ): void {
    const now = this.now();
    member.state = state;
    if (patch.executionId !== undefined) member.executionId = patch.executionId;
    if (patch.blockedBy !== undefined) member.blockedBy = patch.blockedBy;
    applyReason(member, patch);
    if (state === 'stopping') member.startedAt ??= now;
    member.endedAt = state === 'stopped' || state === 'failed' || state === 'skipped' ? now : null;
    member.updatedAt = now;
    this.notifyChange(run, [member.memberId], false);
  }

  /** Announces one batch of changes: the aggregated snapshot, the members, the header, storage. */
  private notifyChange(run: RunInternal, memberIds: readonly string[], header: boolean): void {
    run.view.summary = summarizeStates(run.view.members);
    this.publishSnapshot(run);
    for (const id of memberIds) {
      const member = run.view.members.find((entry) => entry.memberId === id);
      if (member) {
        this.emitDelta({
          type: 'node',
          workspaceId: run.view.workspaceId,
          runId: run.view.id,
          node: copyMember(member),
        });
      }
    }
    if (header) this.publishHeader(run);
    this.markDirty(run, memberIds, header);
  }

  private publishSnapshot(run: RunInternal): void {
    try {
      this.deps.publish?.({ type: 'run', run: this.snapshot(run) });
    } catch {
      // A failing listener must never break orchestration.
    }
  }

  private publishHeader(run: RunInternal): void {
    this.emitDelta({ type: 'run-state', run: this.header(run) });
  }

  private emitDelta(event: WorkspaceDeltaEvent): void {
    try {
      this.deps.publishDelta?.(event);
    } catch {
      // Same: listeners cannot break orchestration.
    }
  }

  private header(run: RunInternal): WorkspaceRunHeader {
    const { view } = run;
    return {
      id: view.id,
      workspaceId: view.workspaceId,
      operation: view.operation,
      status: view.status,
      startedAt: view.startedAt,
      finishedAt: view.finishedAt,
      scope: view.scope ? { ...view.scope, memberIds: [...view.scope.memberIds] } : null,
      resumeOf: view.resumeOf,
      summary: { ...view.summary },
      failurePolicy: view.failurePolicy,
      maxConcurrency: view.maxConcurrency,
      graphRevision: view.graphRevision,
    };
  }

  private snapshot(run: RunInternal): WorkspaceRun {
    return { ...this.header(run), members: run.view.members.map(copyMember) };
  }

  private runMemberOf(run: RunInternal, memberId: string): WorkspaceRunMember {
    const member = run.view.members.find((entry) => entry.memberId === memberId);
    if (!member) throw new Error(`Member ${memberId} is not part of run ${run.view.id}.`);
    return member;
  }

  private doneOf(run: RunInternal): Promise<void> {
    return run.scheduler ? run.scheduler.done : run.stopDone;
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
      this.flushRun(run, false);
      run.scheduler?.dispose();
      this.runs.delete(id);
      this.dropOwners(run);
    }
  }

  private forgetRuns(workspaceId: string): void {
    for (const [id, run] of this.runs) {
      if (run.view.workspaceId !== workspaceId) continue;
      if (run.flushTimer) clearTimeout(run.flushTimer);
      run.flushTimer = undefined;
      run.dirtyMembers.clear();
      run.scheduler?.dispose();
      this.runs.delete(id);
      this.dropOwners(run);
    }
  }

  private dropOwners(run: RunInternal): void {
    for (const [executionId, owner] of this.executionOwners) {
      if (owner.run === run) this.executionOwners.delete(executionId);
    }
  }

  // --- storage -------------------------------------------------------------------------------

  private markDirty(run: RunInternal, memberIds: readonly string[], header: boolean): void {
    if (!this.deps.runs || this.closed) return;
    for (const id of memberIds) run.dirtyMembers.add(id);
    if (header) run.dirtyHeader = true;
    run.flushTimer ??= setTimeout(() => {
      run.flushTimer = undefined;
      this.flushRun(run, false);
    }, this.deps.flushMs ?? DEFAULT_FLUSH_MS);
  }

  /** Writes the run header and the members that changed (all of them with `all`) in one transaction. */
  private flushRun(run: RunInternal, all: boolean): void {
    if (run.flushTimer) clearTimeout(run.flushTimer);
    run.flushTimer = undefined;
    const repository = this.deps.runs;
    if (!repository) return;
    const ids = all ? run.view.members.map((member) => member.memberId) : [...run.dirtyMembers];
    run.dirtyMembers.clear();
    run.dirtyHeader = false;
    const byId = new Map(run.view.members.map((member) => [member.memberId, member]));
    const nodes: WorkspaceRunNodeRow[] = [];
    const attempts: WorkspaceRunAttemptRow[] = [];
    for (const id of ids) {
      const member = byId.get(id);
      if (!member) continue;
      nodes.push(this.nodeRow(run.view.id, member));
      for (const attempt of run.scheduler?.attemptsOf(id) ?? []) {
        attempts.push({
          runId: run.view.id,
          memberId: id,
          attempt: attempt.attempt,
          executionId: attempt.executionId,
          state: attempt.state,
          exitCode: attempt.exitCode,
          reasonCode: attempt.reasonCode ?? null,
          startedAt: attempt.startedAt,
          endedAt: attempt.endedAt,
        });
      }
    }
    try {
      repository.save(this.runRow(run), nodes, attempts);
    } catch {
      // Storing history must never break orchestration (e.g. the workspace was deleted meanwhile).
    }
  }

  private runRow(run: RunInternal): WorkspaceRunRow {
    const { view } = run;
    return {
      id: view.id,
      workspaceId: view.workspaceId,
      operation: view.operation,
      status: view.status,
      scope: view.scope,
      options: run.options,
      graph: run.snapshotGraph,
      graphRevision: view.graphRevision,
      resumeOf: view.resumeOf,
      trigger: 'manual',
      error: null,
      startedAt: view.startedAt,
      finishedAt: view.finishedAt,
    };
  }

  private nodeRow(runId: string, member: WorkspaceRunMember): WorkspaceRunNodeRow {
    return {
      runId,
      memberId: member.memberId,
      state: member.state,
      attempt: member.attempt,
      maxAttempts: member.maxAttempts,
      executionId: member.executionId,
      blockedBy: member.blockedBy,
      reason: member.reason,
      reasonCode: member.reasonCode ?? null,
      reasonParams: member.reasonParams ?? null,
      tolerated: member.tolerated,
      overridden: member.overridden,
      nextRetryAt: member.nextRetryAt,
      startedAt: member.startedAt,
      endedAt: member.endedAt,
      updatedAt: member.updatedAt,
    };
  }

  /** A stored run as the API shows it (names and layers come from the graph saved with it). */
  private hydrate(detail: WorkspaceRunDetailRow): WorkspaceRun {
    const graph = detail.run.graph as Partial<RunGraphSnapshot> | null;
    const known = new Map((graph?.members ?? []).map((member) => [member.memberId, member]));
    const options = detail.run.options as Partial<RunOptionsSnapshot>;
    const members: WorkspaceRunMember[] = detail.nodes.map((node) => {
      const base = known.get(node.memberId);
      return {
        memberId: node.memberId,
        projectId: base?.projectId ?? '',
        projectName: base?.projectName ?? node.memberId,
        actionId: base?.actionId ?? null,
        actionName: base?.actionName ?? null,
        layer: base?.layer ?? 0,
        state: node.state as WorkspaceMemberState,
        executionId: node.executionId,
        blockedBy: node.blockedBy,
        reason: node.reason,
        ...(node.reasonCode ? { reasonCode: node.reasonCode as WorkspaceRunReasonCode } : {}),
        ...(node.reasonParams ? { reasonParams: node.reasonParams } : {}),
        attempt: node.attempt,
        maxAttempts: node.maxAttempts,
        nextRetryAt: node.nextRetryAt,
        startedAt: node.startedAt,
        endedAt: node.endedAt,
        tolerated: node.tolerated,
        overridden: node.overridden,
        updatedAt: node.updatedAt,
      };
    });
    return {
      id: detail.run.id,
      workspaceId: detail.run.workspaceId,
      operation: detail.run.operation,
      status: detail.run.status,
      startedAt: detail.run.startedAt,
      finishedAt: detail.run.finishedAt,
      scope: detail.run.scope as WorkspaceRunScope | null,
      resumeOf: detail.run.resumeOf,
      summary: summarizeStates(members),
      failurePolicy: options.failurePolicy ?? 'continue',
      maxConcurrency: options.maxConcurrency ?? null,
      graphRevision: detail.run.graphRevision,
      members,
    };
  }

  /** The options a run was started with (memory first, then the stored header). */
  private runOptionsOf(runId: string): RunOptionsSnapshot {
    const run = this.runs.get(runId);
    if (run) return run.options;
    const options = (this.deps.runs?.getRun(runId)?.run.options ??
      {}) as Partial<RunOptionsSnapshot>;
    return {
      settleMs: options.settleMs ?? DEFAULT_SETTLE_MS,
      readyTimeoutMs: options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS,
      ...(options.readiness ? { readiness: options.readiness } : {}),
      maxConcurrency: options.maxConcurrency ?? null,
      failurePolicy: options.failurePolicy ?? 'continue',
    };
  }

  private attemptsOf(runId: string, memberId: string): WorkspaceRunAttempt[] {
    const run = this.runs.get(runId);
    if (run?.scheduler) return run.scheduler.attemptsOf(memberId);
    return (this.deps.runs?.listAttempts(runId, memberId) ?? []).map((row) => ({
      attempt: row.attempt,
      executionId: row.executionId,
      state: row.state as WorkspaceRunAttempt['state'],
      exitCode: row.exitCode,
      ...(row.reasonCode ? { reasonCode: row.reasonCode as WorkspaceRunReasonCode } : {}),
      startedAt: row.startedAt,
      endedAt: row.endedAt,
    }));
  }

  // --- live members --------------------------------------------------------------------------

  /** An execution outside any running run changed: tell the workspaces whose members it belongs to. */
  private noteLive(execution: ExecutionRecord): void {
    if (!this.deps.publishDelta) return;
    for (const member of this.deps.repository.listMembersByAction(execution.actionId)) {
      this.liveDirty.set(member.id, member.workspaceId);
    }
    if (this.liveDirty.size === 0) return;
    this.liveTimer ??= setTimeout(() => {
      this.liveTimer = undefined;
      this.flushLive();
    }, this.deps.liveBatchMs ?? DEFAULT_LIVE_BATCH_MS);
  }

  private flushLive(): void {
    const byWorkspace = new Map<string, WorkspaceMemberLive[]>();
    for (const [memberId, workspaceId] of this.liveDirty) {
      const member = this.deps.repository.getMember(memberId);
      if (!member) continue;
      const list = byWorkspace.get(workspaceId) ?? [];
      list.push(this.liveOf(member));
      byWorkspace.set(workspaceId, list);
    }
    this.liveDirty.clear();
    for (const [workspaceId, members] of byWorkspace) {
      this.emitDelta({ type: 'member-live', workspaceId, members });
    }
  }

  private liveOf(member: WorkspaceMemberRecord): WorkspaceMemberLive {
    if (member.actionId === null) {
      return { memberId: member.id, state: 'unconfigured', executionId: null, lastState: null };
    }
    const active = this.activeExecution(member.actionId);
    const last = active ?? this.deps.executions.list({ actionId: member.actionId, limit: 1 })[0];
    const state: WorkspaceMemberLiveState = !active
      ? 'idle'
      : active.state === 'running'
        ? 'running'
        : 'starting';
    return {
      memberId: member.id,
      state,
      executionId: active?.id ?? null,
      lastState: last?.state ?? null,
    };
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

  private memberName(memberId: string): string {
    const member = this.deps.repository.getMember(memberId);
    return member ? this.names(member).projectName : memberId;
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
