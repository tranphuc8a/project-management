import { z } from 'zod';

/**
 * Workspace DAG contracts (`docs/design/15-workspace-dag.md`): edge conditions, per-node policy
 * (timeout, retry, continue-on-error, enabled, canvas position), workspace settings, run scope,
 * node actions and the realtime events of node status. Everything here is additive: omitted
 * fields mean the behaviour from before the DAG existed.
 */

const Id = z.string().trim().min(1).max(200);

/**
 * When a dependency edge is satisfied:
 *  - `on_ready` (default): the dependency reached its readiness (a service `running` and settled,
 *    or a one-shot `succeeded`); a failed dependency blocks the dependent;
 *  - `on_success`: the dependency finished successfully (exit 0);
 *  - `on_complete`: the dependency finished in any terminal state;
 *  - `on_failure`: the dependency finished failed or timed out (otherwise the dependent is skipped).
 */
export const DagEdgeConditionSchema = z.enum([
  'on_ready',
  'on_success',
  'on_complete',
  'on_failure',
]);
export type DagEdgeCondition = z.infer<typeof DagEdgeConditionSchema>;

export const BackoffSchema = z.strictObject({
  kind: z.enum(['fixed', 'exponential']),
  /** Wait before attempt #2, in ms. */
  delayMs: z.number().int().min(0).max(3_600_000),
  /** Exponential growth factor (default 2). */
  factor: z.number().min(1).max(10).optional(),
  maxDelayMs: z.number().int().min(0).max(3_600_000).optional(),
  /** Random spread as a fraction of the delay (0 – 0.5). */
  jitter: z.number().min(0).max(0.5).optional(),
});

export const RetryPolicySchema = z.strictObject({
  /** Total attempts, the first included. */
  maxAttempts: z.number().int().min(1).max(10),
  backoff: BackoffSchema.optional(),
  /** Which outcomes are retried (default both); a cancelled attempt is never retried. */
  retryOn: z
    .array(z.enum(['failed', 'timed_out']))
    .min(1)
    .max(2)
    .optional(),
});

export const CanvasPositionSchema = z.strictObject({
  x: z.number().min(-1_000_000).max(1_000_000),
  y: z.number().min(-1_000_000).max(1_000_000),
});

export const WorkspaceNodeOnErrorSchema = z.enum(['fail', 'continue']);
export const WorkspaceFailurePolicySchema = z.enum(['continue', 'fail_fast']);

/** Per-node policy; `null` clears a value, an omitted field keeps the current one. */
export const WorkspaceNodeFields = {
  label: z.string().trim().min(1).max(100).nullable().optional(),
  timeoutMs: z.number().int().min(1).max(86_400_000).nullable().optional(),
  retry: RetryPolicySchema.nullable().optional(),
  onError: WorkspaceNodeOnErrorSchema.optional(),
  enabled: z.boolean().optional(),
  position: CanvasPositionSchema.nullable().optional(),
};

export const WorkspaceSettingsSchema = z.strictObject({
  /** Nodes in their startup phase at once; null = unlimited. */
  maxConcurrency: z.number().int().min(1).max(16).nullable().optional(),
  failurePolicy: WorkspaceFailurePolicySchema.optional(),
});

/** A subset of a workspace for scoped runs ("run this node", "retry this branch"). */
export const WorkspaceRunScopeSchema = z.strictObject({
  memberIds: z.array(Id).min(1).max(200),
  withDependencies: z.boolean().optional(),
  withDependents: z.boolean().optional(),
});

export const StopWorkspaceRequestSchema = z.object({
  scope: WorkspaceRunScopeSchema.optional(),
});

export const CancelWorkspaceRunRequestSchema = z.object({
  /** Also stop the members this run already started (like `stop`). Default false. */
  stopStarted: z.boolean().optional(),
});

export const WorkspaceRetryModeSchema = z.enum(['failed', 'branch', 'all']);

export const RetryWorkspaceRunRequestSchema = z
  .object({
    mode: WorkspaceRetryModeSchema,
    /** Required for `branch`: the members whose branch is retried. */
    memberIds: z.array(Id).min(1).max(200).optional(),
  })
  .refine(
    (value) => value.mode !== 'branch' || (value.memberIds?.length ?? 0) > 0,
    'Mode "branch" needs memberIds.',
  );

export const WorkspaceNodeActionNameSchema = z.enum([
  'retry',
  'retry_now',
  'skip',
  'cancel',
  'mark_success',
]);

export const WorkspaceNodeActionRequestSchema = z.object({
  action: WorkspaceNodeActionNameSchema,
  /** Recorded in the audit event of `skip` and `mark_success`. */
  reason: z.string().trim().max(500).optional(),
});

export const RunWorkspaceMemberRequestSchema = z.object({
  withDependencies: z.boolean().optional(),
  withDependents: z.boolean().optional(),
  /** Another saved action of the member's project, run ad hoc (not part of a run). */
  actionId: Id.optional(),
});

export const StopWorkspaceMemberRequestSchema = z.object({
  /** Stop the members that depend on it first (default true). */
  cascade: z.boolean().optional(),
});

export type RetryPolicyDto = z.infer<typeof RetryPolicySchema>;
export type BackoffDto = z.infer<typeof BackoffSchema>;
export type CanvasPositionDto = z.infer<typeof CanvasPositionSchema>;
export type WorkspaceNodeOnError = z.infer<typeof WorkspaceNodeOnErrorSchema>;
export type WorkspaceFailurePolicy = z.infer<typeof WorkspaceFailurePolicySchema>;
export type WorkspaceSettingsRequest = z.infer<typeof WorkspaceSettingsSchema>;
export type WorkspaceRunScopeRequest = z.infer<typeof WorkspaceRunScopeSchema>;
export type StopWorkspaceRequest = z.infer<typeof StopWorkspaceRequestSchema>;
export type CancelWorkspaceRunRequest = z.infer<typeof CancelWorkspaceRunRequestSchema>;
export type RetryWorkspaceRunRequest = z.infer<typeof RetryWorkspaceRunRequestSchema>;
export type WorkspaceRetryMode = z.infer<typeof WorkspaceRetryModeSchema>;
export type WorkspaceNodeActionName = z.infer<typeof WorkspaceNodeActionNameSchema>;
export type WorkspaceNodeActionRequest = z.infer<typeof WorkspaceNodeActionRequestSchema>;
export type RunWorkspaceMemberRequest = z.infer<typeof RunWorkspaceMemberRequestSchema>;
export type StopWorkspaceMemberRequest = z.infer<typeof StopWorkspaceMemberRequestSchema>;

// --- graph validation (`POST /workspaces/:id/graph/validate`) ----------------------------------

export const WORKSPACE_GRAPH_ISSUE_CODES = [
  'duplicate_member',
  'unknown_member',
  'self_dependency',
  'duplicate_dependency',
  'invalid_condition',
  'cycle',
  'reference_invalid',
  'too_many_members',
  'too_many_dependencies',
] as const;
export type WorkspaceGraphIssueCode = (typeof WORKSPACE_GRAPH_ISSUE_CODES)[number];

export const WORKSPACE_GRAPH_WARNING_CODES = [
  'edge_waits_for_exit',
  'retry_multiplies_action_attempts',
  'no_action',
] as const;
export type WorkspaceGraphWarningCode = (typeof WORKSPACE_GRAPH_WARNING_CODES)[number];

export interface WorkspaceGraphIssueDto {
  code: WorkspaceGraphIssueCode;
  memberId?: string;
  dependsOnMemberId?: string;
  /** For `cycle`: ids following "depends on", the first id repeated at the end. */
  cycle?: string[];
  projectId?: string;
  actionId?: string | null;
}

export interface WorkspaceGraphWarningDto {
  code: WorkspaceGraphWarningCode;
  memberId?: string;
  dependsOnMemberId?: string;
  /** Values for the wording: `attempts`, `actionAttempts`, `total`, `condition`. */
  params?: Record<string, string | number>;
}

export interface WorkspaceGraphValidationDto {
  valid: boolean;
  issues: WorkspaceGraphIssueDto[];
  warnings: WorkspaceGraphWarningDto[];
  /** Start layers of the graph as sent; empty when `valid` is false. */
  layers: string[][];
}

// --- runs ---------------------------------------------------------------------------------------

export interface WorkspaceRunScopeDto {
  memberIds: string[];
  withDependencies: boolean;
  withDependents: boolean;
}

/** Counts of members by group: waiting = pending/queued/retrying; active = starting/running/stopping. */
export interface WorkspaceRunSummaryDto {
  total: number;
  waiting: number;
  active: number;
  succeeded: number;
  failed: number;
  /** Failed members whose failure was tolerated (`onError: 'continue'`); also counted in `failed`. */
  tolerated: number;
  blocked: number;
  skipped: number;
  stopped: number;
}

export type WorkspaceAttemptStateDto =
  'running' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled';

export interface WorkspaceRunAttemptDto {
  attempt: number;
  executionId: string | null;
  state: WorkspaceAttemptStateDto;
  exitCode: number | null;
  reasonCode?: string;
  startedAt: number | null;
  endedAt: number | null;
}

/** An execution started from "run another action" on a node; it belongs to no run. */
export interface WorkspaceAdHocExecutionDto {
  executionId: string;
  actionId: string;
  actionName: string | null;
  state: string;
  startedAt: number;
}

/** One member's live state outside any run (`workspace.member.live`). */
export interface WorkspaceMemberLiveDto {
  memberId: string;
  state: 'unconfigured' | 'idle' | 'starting' | 'running';
  executionId: string | null;
  lastState: string | null;
}

/** Realtime: topic `workspace:<id>`, type `workspace.member.live`. */
export interface WorkspaceMemberLiveEventData {
  members: WorkspaceMemberLiveDto[];
}

export const WORKSPACE_NODE_STATE_EVENT = 'workspace.node.state';
export const WORKSPACE_RUN_STATE_EVENT = 'workspace.run.state';
export const WORKSPACE_MEMBER_LIVE_EVENT = 'workspace.member.live';
