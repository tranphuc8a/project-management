import { z } from 'zod';
import type { ApiErrorCode } from './errors';
import { EnvKeySchema, EnvValueSchema } from './environments';
import {
  DagEdgeConditionSchema,
  WorkspaceFailurePolicySchema,
  WorkspaceNodeFields,
  WorkspaceRunScopeSchema,
  WorkspaceSettingsSchema,
  type CanvasPositionDto,
  type DagEdgeCondition,
  type RetryPolicyDto,
  type WorkspaceAdHocExecutionDto,
  type WorkspaceFailurePolicy,
  type WorkspaceNodeOnError,
  type WorkspaceRunAttemptDto,
  type WorkspaceRunScopeDto,
  type WorkspaceRunSummaryDto,
} from './workspace-dag';

/** Workspaces: groups of projects started in dependency order and stopped in reverse (US6). */

const Id = z.string().trim().min(1).max(200);

export const WorkspaceMemberReadinessSchema = z.enum(['running', 'succeeded']);

export const WorkspaceMemberStateSchema = z.enum([
  'pending',
  'starting',
  'running',
  'succeeded',
  'failed',
  'blocked',
  'skipped',
  'stopping',
  'stopped',
  /** Dependencies are satisfied; waiting for a free slot (`maxConcurrency`). */
  'queued',
  /** A failed attempt is waiting out its backoff before the next one. */
  'retrying',
]);

export const WorkspaceRunOperationSchema = z.enum(['start', 'stop']);

export const WorkspaceRunStatusSchema = z.enum([
  'in_progress',
  'completed',
  'partial',
  'failed',
  'cancelled',
]);

export const WorkspaceMemberLiveStateSchema = z.enum([
  'unconfigured',
  'idle',
  'starting',
  'running',
]);

export const CreateWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(4000).optional(),
  sharedEnvProfileId: Id.nullable().optional(),
  /** Nodes in their startup phase at once; null/omitted = unlimited. */
  maxConcurrency: z.number().int().min(1).max(16).nullable().optional(),
  failurePolicy: WorkspaceFailurePolicySchema.optional(),
});

export const UpdateWorkspaceSchema = CreateWorkspaceSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'At least one workspace field must be provided.',
);

const MemberFields = {
  /** The action that starts the member; null/omitted until the user chooses one. */
  actionId: Id.nullable().optional(),
  role: z.string().trim().min(1).max(50).optional(),
  /** When dependents may start: the member `running` (a service) or `succeeded` (a one-shot). */
  readiness: WorkspaceMemberReadinessSchema.optional(),
  /** Per-member environment values layered over the action's own (never echoed back). */
  envOverrides: z.record(EnvKeySchema, EnvValueSchema).optional(),
  ...WorkspaceNodeFields,
};

export const AddWorkspaceMemberSchema = z.object({
  projectId: Id,
  ...MemberFields,
});

export const UpdateWorkspaceMemberSchema = z
  .object(MemberFields)
  .refine((value) => Object.keys(value).length > 0, 'At least one member field must be provided.');

export const WorkspaceDependencySchema = z.object({
  memberId: Id,
  dependsOnMemberId: Id,
  /** Omitted = `on_ready` (the behaviour before conditions existed). */
  condition: DagEdgeConditionSchema.optional(),
});

/** `PATCH /workspaces/:id/dependencies/:memberId/:dependsOnMemberId`. */
export const UpdateWorkspaceDependencySchema = z.object({
  condition: DagEdgeConditionSchema,
});

const GraphBodyFields = {
  members: z
    .array(
      z.object({
        /** Existing member id to keep, or the id a new member takes so edges can name it. */
        id: Id.optional(),
        projectId: Id,
        ...MemberFields,
      }),
    )
    .max(200),
  dependencies: z.array(WorkspaceDependencySchema).max(2000),
  /** Replaces `maxConcurrency` / `failurePolicy` when given (an omitted field keeps its value). */
  settings: WorkspaceSettingsSchema.optional(),
};

/**
 * `PUT /workspaces/:id/graph`: the complete graph; whatever is not listed is removed. With
 * `baseRevision` the save is refused (409 `WORKSPACE_GRAPH_STALE`) when the graph changed since
 * that revision; without it the save always applies (older clients).
 */
export const ReplaceWorkspaceGraphSchema = z.object({
  ...GraphBodyFields,
  baseRevision: z.number().int().min(0).optional(),
});

/** `POST /workspaces/:id/graph/validate`: the same graph body, nothing is saved. */
export const ValidateWorkspaceGraphSchema = z.object(GraphBodyFields);

export const StartWorkspaceRequestSchema = z.object({
  /** Overrides every member's readiness for this run. Default: each member's own setting. */
  readiness: WorkspaceMemberReadinessSchema.optional(),
  settleMs: z.number().int().min(0).max(60_000).optional(),
  readyTimeoutMs: z.number().int().min(100).max(3_600_000).optional(),
  /** Members without an action are skipped instead of refusing the start. */
  skipUnconfigured: z.boolean().optional(),
  /** Run only these members (see `WorkspaceRunScopeSchema`); others keep their live state. */
  scope: WorkspaceRunScopeSchema.optional(),
  /** Overrides the workspace setting for this run (null = unlimited). */
  maxConcurrency: z.number().int().min(1).max(16).nullable().optional(),
  failurePolicy: WorkspaceFailurePolicySchema.optional(),
});

export const WorkspaceRunListQuerySchema = z.object({
  operation: WorkspaceRunOperationSchema.optional(),
  status: WorkspaceRunStatusSchema.optional(),
  /** Page size (default 50). */
  limit: z.coerce.number().int().min(1).max(200).optional(),
  /** Only runs started before this time (epoch ms): the cursor of the next page. */
  before: z.coerce.number().int().min(0).optional(),
});

export const WorkspaceErrorCodeSchema = z.enum([
  'WORKSPACE_NOT_FOUND',
  'WORKSPACE_NAME_CONFLICT',
  'WORKSPACE_MEMBER_NOT_FOUND',
  'WORKSPACE_MEMBER_CONFLICT',
  'WORKSPACE_REFERENCE_INVALID',
  'WORKSPACE_GRAPH_INVALID',
  'WORKSPACE_BUSY',
  'WORKSPACE_NOT_READY',
  'WORKSPACE_RUN_NOT_FOUND',
  /** `PUT /graph` with a `baseRevision` older than the stored graph. */
  'WORKSPACE_GRAPH_STALE',
  /** A node action that the node's current state does not allow. */
  'WORKSPACE_NODE_ACTION_INVALID',
]);

export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceSchema>;
export type UpdateWorkspaceRequest = z.infer<typeof UpdateWorkspaceSchema>;
export type AddWorkspaceMemberRequest = z.infer<typeof AddWorkspaceMemberSchema>;
export type UpdateWorkspaceMemberRequest = z.infer<typeof UpdateWorkspaceMemberSchema>;
export type WorkspaceDependencyRequest = z.infer<typeof WorkspaceDependencySchema>;
export type ReplaceWorkspaceGraphRequest = z.infer<typeof ReplaceWorkspaceGraphSchema>;
export type StartWorkspaceRequest = z.infer<typeof StartWorkspaceRequestSchema>;
export type ValidateWorkspaceGraphRequest = z.infer<typeof ValidateWorkspaceGraphSchema>;
export type UpdateWorkspaceDependencyRequest = z.infer<typeof UpdateWorkspaceDependencySchema>;
export type WorkspaceErrorCode = z.infer<typeof WorkspaceErrorCodeSchema>;
export type WorkspaceMemberReadiness = z.infer<typeof WorkspaceMemberReadinessSchema>;
export type WorkspaceMemberStateDto = z.infer<typeof WorkspaceMemberStateSchema>;
export type WorkspaceRunOperationDto = z.infer<typeof WorkspaceRunOperationSchema>;
export type WorkspaceRunStatusDto = z.infer<typeof WorkspaceRunStatusSchema>;
export type WorkspaceMemberLiveStateDto = z.infer<typeof WorkspaceMemberLiveStateSchema>;

export const WORKSPACE_ERROR_API_CODE: Record<WorkspaceErrorCode, ApiErrorCode> = {
  WORKSPACE_NOT_FOUND: 'NOT_FOUND',
  WORKSPACE_NAME_CONFLICT: 'CONFLICT',
  WORKSPACE_MEMBER_NOT_FOUND: 'NOT_FOUND',
  WORKSPACE_MEMBER_CONFLICT: 'CONFLICT',
  WORKSPACE_REFERENCE_INVALID: 'VALIDATION_FAILED',
  WORKSPACE_GRAPH_INVALID: 'VALIDATION_FAILED',
  WORKSPACE_BUSY: 'CONFLICT',
  WORKSPACE_NOT_READY: 'CONFLICT',
  WORKSPACE_RUN_NOT_FOUND: 'NOT_FOUND',
  WORKSPACE_GRAPH_STALE: 'CONFLICT',
  WORKSPACE_NODE_ACTION_INVALID: 'CONFLICT',
};

/** Realtime: run snapshots of one workspace are published on this topic as `WORKSPACE_RUN_EVENT`. */
export const WORKSPACE_RUN_EVENT = 'workspace.run';
export const workspaceTopic = (workspaceId: string): string => `workspace:${workspaceId}`;
export const WORKSPACES_TOPIC = 'workspaces';
export const WORKSPACES_CHANGED_EVENT = 'workspaces.changed';

/** Realtime: topic `workspace:<id>`, type `workspace.run`; `run` is the complete snapshot. */
export interface WorkspaceRunEventData {
  run: WorkspaceRunDto;
}

/** Realtime: topic `workspaces`, type `workspaces.changed`; clients refetch lists/details. */
export interface WorkspacesChangedEventData {
  id: string;
  change: 'created' | 'updated' | 'deleted' | 'graph' | 'run';
  /** The graph revision after a `graph` change (the server sends it from FB-D3 on). */
  revision?: number;
  runId?: string;
  operation?: WorkspaceRunOperationDto;
  status?: WorkspaceRunStatusDto;
}

export interface WorkspaceDto {
  id: string;
  name: string;
  description: string;
  sharedEnvProfileId: string | null;
  /** Nodes in their startup phase at once; null = unlimited. */
  maxConcurrency: number | null;
  failurePolicy: WorkspaceFailurePolicy;
  /** Increases with every change of members/dependencies/settings (optimistic locking). */
  graphRevision: number;
  createdAt: number;
  updatedAt: number;
}

/** Environment override values are write-only: only their names are returned. */
export interface WorkspaceMemberDto {
  id: string;
  workspaceId: string;
  projectId: string;
  actionId: string | null;
  role: string;
  readiness: WorkspaceMemberReadiness;
  envOverrideKeys: string[];
  /** Display name replacing "project · action"; null = default. */
  label: string | null;
  /** Limit from the start of an attempt until ready/finished; null = the run's default. */
  timeoutMs: number | null;
  retry: RetryPolicyDto | null;
  onError: WorkspaceNodeOnError;
  enabled: boolean;
  /** Canvas position; null = not placed yet (auto layout). */
  position: CanvasPositionDto | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceDependencyDto {
  workspaceId: string;
  memberId: string;
  dependsOnMemberId: string;
  condition: DagEdgeCondition;
}

export interface WorkspaceDetailDto {
  workspace: WorkspaceDto;
  members: WorkspaceMemberDto[];
  dependencies: WorkspaceDependencyDto[];
}

/** `GET /workspaces/:id/graph`. */
export interface WorkspaceGraphDto {
  workspaceId: string;
  members: string[];
  dependencies: { memberId: string; dependsOnMemberId: string; condition: DagEdgeCondition }[];
  revision: number;
  /** Longest chain of members from a root dependency to the last dependent (start order). */
  criticalPath: string[];
  /** Start layers: dependencies before dependents; members of one layer may start together. */
  layers: string[][];
  startOrder: string[];
  stopOrder: string[];
}

export interface WorkspaceReadinessIssueDto {
  memberId: string;
  projectId: string;
  code: 'no_action' | 'action_not_found';
}

export interface WorkspaceMemberReadinessDto {
  memberId: string;
  projectId: string;
  projectName: string;
  actionId: string | null;
  actionName: string | null;
  ready: boolean;
  issues: WorkspaceReadinessIssueDto['code'][];
}

export interface WorkspaceReadinessDto {
  workspaceId: string;
  ready: boolean;
  members: WorkspaceMemberReadinessDto[];
  issues: WorkspaceReadinessIssueDto[];
}

export interface WorkspaceMemberStatusDto {
  memberId: string;
  projectId: string;
  actionId: string | null;
  state: WorkspaceMemberLiveStateDto;
  executionId: string | null;
  lastState: string | null;
}

export interface WorkspaceStatusDto {
  workspaceId: string;
  members: WorkspaceMemberStatusDto[];
  activeRunId: string | null;
}

/** Stable codes of `WorkspaceRunMemberDto.reasonCode`; the web app translates them. */
export const WORKSPACE_RUN_REASON_CODES = [
  'start_cancelled',
  'dependency_blocked',
  'no_start_action',
  'execution_record_missing',
  'process_failed_to_start',
  'process_exit_code',
  'process_timed_out',
  'cancelled_before_ready',
  'finish_timeout',
  'ready_timeout',
  'not_running',
  'still_running_after_stop',
  'stop_failed',
  'condition_not_met',
  'fail_fast',
  'disabled',
  'manually_skipped',
  'marked_success',
  'retries_exhausted',
  'retry_scheduled',
  'interrupted',
  'slot_wait',
] as const;
export type WorkspaceRunReasonCodeDto = (typeof WORKSPACE_RUN_REASON_CODES)[number];

export interface WorkspaceRunMemberDto {
  memberId: string;
  projectId: string;
  projectName: string;
  actionId: string | null;
  actionName: string | null;
  layer: number;
  state: WorkspaceMemberStateDto;
  executionId: string | null;
  /** Failed members keeping this one from starting (state `blocked`). */
  blockedBy: string[];
  /** English text of the reason (a fallback); null when the member has none. */
  reason: string | null;
  /** Stable code of `reason`; absent for a free-form reason (older snapshots, unexpected errors). */
  reasonCode?: WorkspaceRunReasonCodeDto;
  /** Values the wording of `reasonCode` needs: `names`, `code`, `ms` or `detail`. */
  reasonParams?: Record<string, string | number>;
  /** 0 until the first attempt starts. */
  attempt: number;
  /** Total attempts allowed (1 = no retry). */
  maxAttempts: number;
  /** When the next attempt starts while the member is `retrying`; null otherwise. */
  nextRetryAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  /** The member failed but `onError: 'continue'` tolerated it (state stays `failed`). */
  tolerated: boolean;
  /** The outcome was set by hand (`mark_success`, `skip`). */
  overridden: boolean;
  updatedAt: number;
}

/** `POST /workspaces/:id/start|stop` answers with this at once; progress follows by event. */
export interface WorkspaceRunDto {
  id: string;
  workspaceId: string;
  operation: WorkspaceRunOperationDto;
  status: WorkspaceRunStatusDto;
  startedAt: number;
  finishedAt: number | null;
  /** Null for a run of the whole workspace. */
  scope: WorkspaceRunScopeDto | null;
  /** The run this one continues ("retry from the failed nodes"); null otherwise. */
  resumeOf: string | null;
  summary: WorkspaceRunSummaryDto;
  /** Settings the run was started with (the workspace's, unless the request overrode them). */
  failurePolicy: WorkspaceFailurePolicy;
  maxConcurrency: number | null;
  graphRevision: number;
  members: WorkspaceRunMemberDto[];
}

/** A run without its members (`workspace.run.state` events keep the traffic small). */
export type WorkspaceRunHeaderDto = Omit<WorkspaceRunDto, 'members'>;

/** Realtime: topic `workspace:<id>`, type `workspace.node.state`: ONE member changed. */
export interface WorkspaceNodeStateEventData {
  runId: string;
  node: WorkspaceRunMemberDto;
}

/** Realtime: topic `workspace:<id>`, type `workspace.run.state`: the run's own state changed. */
export interface WorkspaceRunStateEventData {
  run: WorkspaceRunHeaderDto;
}

/** `POST /workspaces/:id/members/:memberId/run`: a scoped run, or an ad hoc execution. */
export interface WorkspaceMemberRunResultDto {
  /** Set unless `actionId` asked for an ad hoc execution. */
  run: WorkspaceRunDto | null;
  adHoc: WorkspaceAdHocExecutionDto | null;
}

/** `GET /workspaces/:id/runs/:runId/nodes/:memberId`. */
export interface WorkspaceNodeDetailDto {
  runId: string;
  member: WorkspaceRunMemberDto;
  attempts: WorkspaceRunAttemptDto[];
  adHoc: WorkspaceAdHocExecutionDto[];
}
