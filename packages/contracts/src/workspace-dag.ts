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

// --- plan / dry-run (`POST /workspaces/:id/plan`, docs/design/15 §2.5.6) -------------------------

export const WorkspacePlanOperationSchema = z.enum(['start', 'stop']);

/** The same overrides a start accepts, so the preview can match the run that would follow. */
export const WorkspacePlanRequestSchema = z.object({
  operation: WorkspacePlanOperationSchema.optional(),
  scope: WorkspaceRunScopeSchema.optional(),
  maxConcurrency: z.number().int().min(1).max(16).nullable().optional(),
  failurePolicy: WorkspaceFailurePolicySchema.optional(),
});

export type WorkspacePlanOperation = z.infer<typeof WorkspacePlanOperationSchema>;
export type WorkspacePlanRequest = z.infer<typeof WorkspacePlanRequestSchema>;

export const WORKSPACE_PLAN_SKIP_REASONS = [
  /** The node is switched off (`enabled: false`). */
  'disabled',
  /** The node has no action to start. */
  'no_action',
  /** An `on_failure` handler: it only runs when a node it follows fails. */
  'on_failure_only',
  /** Not part of the requested scope. */
  'out_of_scope',
] as const;
export type WorkspacePlanSkipReason = (typeof WORKSPACE_PLAN_SKIP_REASONS)[number];

export type WorkspacePlanWarningCode =
  | WorkspaceGraphWarningCode
  /** A node in scope follows a node outside it; the plan assumes that one is ready. */
  | 'out_of_scope_dependency'
  | 'nothing_to_run';

export interface WorkspacePlanStepDto {
  memberId: string;
  /** Start layer in the whole graph (0 = no dependencies). */
  layer: number;
  /** Index into `waves`: the round in which the node would start (concurrency limit applied). */
  waveEstimate: number;
  /** Median `durationMs` of the action's last (at most 20) succeeded executions; null = no history. */
  estimatedMs: number | null;
  /** Total attempts the node may make (retry policy; 1 = none). */
  maxAttempts: number;
}

export interface WorkspacePlanSkippedDto {
  memberId: string;
  reason: WorkspacePlanSkipReason;
}

export interface WorkspacePlanWarningDto {
  code: WorkspacePlanWarningCode;
  memberId?: string;
  dependsOnMemberId?: string;
  params?: Record<string, string | number>;
}

export interface WorkspacePlanDto {
  workspaceId: string;
  operation: WorkspacePlanOperation;
  /** Graph revision the plan was computed from. */
  graphRevision: number;
  /** Nodes that would run, in start order (stop order for `stop`). */
  steps: WorkspacePlanStepDto[];
  /** `steps` grouped by wave: the nodes of a wave may start together. */
  waves: string[][];
  skipped: WorkspacePlanSkippedDto[];
  warnings: WorkspacePlanWarningDto[];
  /** Heaviest chain of steps (by estimate when every step has one, else the longest chain). */
  criticalPath: string[];
  /** Sum along `criticalPath`; null unless every step has an estimate (nothing is invented). */
  estimatedMs: number | null;
  /** Steps without history. */
  unknownEstimates: number;
  maxConcurrency: number | null;
  failurePolicy: WorkspaceFailurePolicy;
}

// --- export / import (`GET /workspaces/:id/export`, `POST /workspaces/import`, §2.8) ------------

export const WORKSPACE_EXPORT_FORMAT = 'dwp.workspace-graph';
export const WORKSPACE_EXPORT_VERSION = 1;

const ExportKey = z.string().trim().min(1).max(100);

export const WorkspaceExportMemberSchema = z.object({
  /** Stable name of the node inside the file; edges refer to it. */
  key: ExportKey,
  /** How the importer finds the project on another machine: path first, then name. */
  project: z.object({
    name: z.string().trim().min(1).max(200),
    path: z.string().max(4000),
  }),
  /** Action name within the project; null = no action chosen. */
  actionName: z.string().max(200).nullable().optional(),
  role: z.string().trim().min(1).max(50).optional(),
  readiness: z.enum(['running', 'succeeded']).optional(),
  label: z.string().trim().min(1).max(100).nullable().optional(),
  timeoutMs: z.number().int().min(1).max(86_400_000).nullable().optional(),
  retry: RetryPolicySchema.nullable().optional(),
  onError: WorkspaceNodeOnErrorSchema.optional(),
  enabled: z.boolean().optional(),
  position: CanvasPositionSchema.nullable().optional(),
  /** Names only (values are never exported): the importer reports they were not carried over. */
  envOverrideKeys: z.array(z.string().max(200)).max(200).optional(),
});

export const WorkspaceExportFileSchema = z.object({
  format: z.literal(WORKSPACE_EXPORT_FORMAT),
  /** Files from a newer version are refused with a clear message instead of guessed at. */
  version: z.number().int().min(1),
  exportedAt: z.number().int().min(0).optional(),
  workspace: z.object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(4000).optional(),
    maxConcurrency: z.number().int().min(1).max(16).nullable().optional(),
    failurePolicy: WorkspaceFailurePolicySchema.optional(),
  }),
  members: z.array(WorkspaceExportMemberSchema).max(200),
  dependencies: z
    .array(
      z.object({
        member: ExportKey,
        dependsOn: ExportKey,
        condition: DagEdgeConditionSchema.optional(),
      }),
    )
    .max(2000),
});

/** How the user settled one node of the file that the importer could not place by itself. */
export const WorkspaceImportResolutionSchema = z.union([
  z.strictObject({ projectId: Id }),
  z.strictObject({ skip: z.literal(true) }),
]);

export const ImportWorkspaceRequestSchema = z.object({
  file: WorkspaceExportFileSchema,
  /** `check` only reports (nothing is written); `apply` creates a NEW workspace. */
  mode: z.enum(['check', 'apply']),
  /** Name of the new workspace; default: the name in the file. A taken name is refused. */
  name: z.string().trim().min(1).max(200).optional(),
  /** Node key -> chosen project, or skip. */
  resolutions: z.record(ExportKey, WorkspaceImportResolutionSchema).optional(),
});

export type WorkspaceExportMemberFile = z.infer<typeof WorkspaceExportMemberSchema>;
export type WorkspaceExportFile = z.infer<typeof WorkspaceExportFileSchema>;
export type WorkspaceImportResolution = z.infer<typeof WorkspaceImportResolutionSchema>;
export type ImportWorkspaceRequest = z.infer<typeof ImportWorkspaceRequestSchema>;

export const WORKSPACE_IMPORT_ISSUE_CODES = [
  'unsupported_version',
  'duplicate_key',
  'unknown_key',
  'self_dependency',
  'duplicate_dependency',
  'cycle',
  /** A node has no project on this machine and the user has not settled it. */
  'project_missing',
  /** More than one local project fits the node. */
  'project_ambiguous',
  /** A chosen project does not exist. */
  'resolution_invalid',
  /** A workspace with the name already exists: nothing is overwritten. */
  'name_conflict',
  /** Nothing would be imported. */
  'no_members',
] as const;
export type WorkspaceImportIssueCode = (typeof WORKSPACE_IMPORT_ISSUE_CODES)[number];

export const WORKSPACE_IMPORT_WARNING_CODES = [
  /** The project's action of that name does not exist: the node is imported without an action. */
  'action_missing',
  /** The node had environment overrides; values are never exported. */
  'env_overrides_dropped',
  /** The node was skipped on the user's request; edges of it are dropped. */
  'member_skipped',
  /** Project matched by name because the path differs on this machine. */
  'project_matched_by_name',
] as const;
export type WorkspaceImportWarningCode = (typeof WORKSPACE_IMPORT_WARNING_CODES)[number];

export interface WorkspaceImportIssueDto {
  code: WorkspaceImportIssueCode;
  key?: string;
  dependsOnKey?: string;
  /** For `cycle`: keys following "depends on", the first repeated at the end. */
  cycle?: string[];
  name?: string;
  version?: number;
}

export interface WorkspaceImportWarningDto {
  code: WorkspaceImportWarningCode;
  key: string;
  params?: Record<string, string | number>;
}

export interface WorkspaceImportCandidateDto {
  id: string;
  name: string;
  path: string;
}

export interface WorkspaceImportMemberDto {
  key: string;
  label: string | null;
  project: { name: string; path: string };
  /** `matched`: by path; `by_name`: path differs; `chosen`: settled by the user; `skipped`. */
  match: 'matched' | 'by_name' | 'chosen' | 'skipped' | 'ambiguous' | 'missing';
  projectId: string | null;
  /** Local projects that could take the node (ambiguous or missing: all active projects). */
  candidates: WorkspaceImportCandidateDto[];
  actionName: string | null;
  actionId: string | null;
  actionMissing: boolean;
  envOverrideKeys: string[];
}

export interface WorkspaceImportReportDto {
  /** Nothing blocks applying the file as it is. */
  canApply: boolean;
  name: string;
  members: WorkspaceImportMemberDto[];
  /** Edges that survive (both ends kept). */
  dependencyCount: number;
  issues: WorkspaceImportIssueDto[];
  warnings: WorkspaceImportWarningDto[];
}
