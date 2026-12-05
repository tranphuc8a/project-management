import type { DagEdgeCondition, GraphIssue, GraphWarning } from '@dwp/core';
import type { ExecutionStateValue } from '@dwp/storage';

/**
 * State of one member inside a run.
 *  - start run: pending -> starting -> running | succeeded | failed; blocked (a dependency failed,
 *    never started); skipped (nothing to start); stopped (its execution was cancelled).
 *  - stop run:  pending -> stopping -> stopped | failed; skipped (it was not running).
 */
export type WorkspaceMemberState =
  | 'pending'
  | 'starting'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'blocked'
  | 'skipped'
  | 'stopping'
  | 'stopped'
  /** Dependencies satisfied, waiting for a free slot (`maxConcurrency`). */
  | 'queued'
  /** A failed attempt waits out its backoff before the next one. */
  | 'retrying';

export type WorkspaceRunOperation = 'start' | 'stop';

/**
 *  - in_progress: still orchestrating.
 *  - completed: every member ended well (running/succeeded/skipped, or stopped/skipped).
 *  - partial: some members are fine, others failed or were blocked.
 *  - failed: nothing ended well.
 *  - cancelled: stopped on request before it could finish.
 */
export type WorkspaceRunStatus = 'in_progress' | 'completed' | 'partial' | 'failed' | 'cancelled';

export type WorkspaceRunReasonCode =
  | 'start_cancelled'
  | 'dependency_blocked'
  | 'no_start_action'
  | 'execution_record_missing'
  | 'process_failed_to_start'
  | 'process_exit_code'
  | 'process_timed_out'
  | 'cancelled_before_ready'
  | 'finish_timeout'
  | 'ready_timeout'
  | 'not_running'
  | 'still_running_after_stop'
  | 'stop_failed';

/** A member reason: the English text plus its stable code (and the values it was built from). */
export interface WorkspaceRunReason {
  reason: string;
  reasonCode?: WorkspaceRunReasonCode;
  reasonParams?: Record<string, string | number>;
}

export interface WorkspaceRunMember {
  memberId: string;
  projectId: string;
  projectName: string;
  actionId: string | null;
  actionName: string | null;
  /** Index of the topological layer (0 = no dependencies). Members of one layer are independent. */
  layer: number;
  state: WorkspaceMemberState;
  executionId: string | null;
  /** Failed members that keep this one from starting (state `blocked`), transitively. */
  blockedBy: string[];
  /** Why the member failed, was blocked or skipped; null otherwise (English, a fallback). */
  reason: string | null;
  /** Stable code of `reason`, so clients can translate it; absent for free-form reasons. */
  reasonCode?: WorkspaceRunReasonCode;
  /** Values the code's wording needs (`names`, `code`, `ms`, `detail`). */
  reasonParams?: Record<string, string | number>;
  updatedAt: number;
}

export interface WorkspaceRun {
  id: string;
  workspaceId: string;
  operation: WorkspaceRunOperation;
  status: WorkspaceRunStatus;
  startedAt: number;
  finishedAt: number | null;
  members: WorkspaceRunMember[];
}

export type WorkspaceEvent = { type: 'run'; run: WorkspaceRun };

export type WorkspaceMemberReadinessCode = 'no_action' | 'action_not_found';

export interface WorkspaceReadinessIssue {
  memberId: string;
  projectId: string;
  code: WorkspaceMemberReadinessCode;
}

export interface WorkspaceMemberReadinessReport {
  memberId: string;
  projectId: string;
  projectName: string;
  actionId: string | null;
  actionName: string | null;
  ready: boolean;
  issues: WorkspaceMemberReadinessCode[];
}

/** Whether the workspace can be started as configured (every member has a runnable action). */
export interface WorkspaceReadiness {
  workspaceId: string;
  ready: boolean;
  members: WorkspaceMemberReadinessReport[];
  issues: WorkspaceReadinessIssue[];
}

/** Live state of a member independent of any run: what its action is doing right now. */
export type WorkspaceMemberLiveState = 'unconfigured' | 'idle' | 'starting' | 'running';

export interface WorkspaceMemberStatus {
  memberId: string;
  projectId: string;
  actionId: string | null;
  state: WorkspaceMemberLiveState;
  /** The active execution, if any. */
  executionId: string | null;
  /** State of the most recent execution of the action (`null` if it never ran). */
  lastState: ExecutionStateValue | null;
}

export interface WorkspaceStatus {
  workspaceId: string;
  members: WorkspaceMemberStatus[];
  /** The start/stop run in progress, if any. */
  activeRunId: string | null;
}

export interface WorkspaceGraphView {
  workspaceId: string;
  members: string[];
  dependencies: { memberId: string; dependsOnMemberId: string; condition: DagEdgeCondition }[];
  /** Raised by every change of members, dependencies or settings (optimistic locking). */
  revision: number;
  /** Longest chain of members from a root dependency to the last dependent, in start order. */
  criticalPath: string[];
  /** Start layers: dependencies before dependents, each layer may start in parallel. */
  layers: string[][];
  startOrder: string[];
  stopOrder: string[];
}

export interface StartWorkspaceOptions {
  /**
   * Overrides each member's own readiness: when dependents may start.
   *  - `running` (default per member): the dependency's execution is `running` and stayed so for
   *    `settleMs`, or already `succeeded`.
   *  - `succeeded`: the dependency must have finished successfully (one-shot setup steps).
   */
  readiness?: 'running' | 'succeeded';
  /** How long an execution must stay `running` to count as ready. Default 300 ms. */
  settleMs?: number;
  /** Give up on a dependency that is not ready after this long. Default 120 s. */
  readyTimeoutMs?: number;
  /** Members without an action are skipped instead of refusing the start. */
  skipUnconfigured?: boolean;
}

/** Result of `WorkspacesService.validateGraph`: the issues of the proposal and its warnings. */
export interface WorkspaceGraphValidation {
  valid: boolean;
  issues: Array<
    | GraphIssue
    | {
        code: 'reference_invalid';
        memberId: string;
        projectId: string;
        actionId: string | null;
      }
  >;
  warnings: GraphWarning[];
  /** Start layers of the graph as sent; empty when `valid` is false. */
  layers: string[][];
}
