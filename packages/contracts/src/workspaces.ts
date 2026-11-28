import { z } from 'zod';
import type { ApiErrorCode } from './errors';
import { EnvKeySchema, EnvValueSchema } from './environments';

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
});

/** `PUT /workspaces/:id/graph`: the complete graph; whatever is not listed is removed. */
export const ReplaceWorkspaceGraphSchema = z.object({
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
});

export const StartWorkspaceRequestSchema = z.object({
  /** Overrides every member's readiness for this run. Default: each member's own setting. */
  readiness: WorkspaceMemberReadinessSchema.optional(),
  settleMs: z.number().int().min(0).max(60_000).optional(),
  readyTimeoutMs: z.number().int().min(100).max(3_600_000).optional(),
  /** Members without an action are skipped instead of refusing the start. */
  skipUnconfigured: z.boolean().optional(),
});

export const WorkspaceRunListQuerySchema = z.object({
  operation: WorkspaceRunOperationSchema.optional(),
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
]);

export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceSchema>;
export type UpdateWorkspaceRequest = z.infer<typeof UpdateWorkspaceSchema>;
export type AddWorkspaceMemberRequest = z.infer<typeof AddWorkspaceMemberSchema>;
export type UpdateWorkspaceMemberRequest = z.infer<typeof UpdateWorkspaceMemberSchema>;
export type WorkspaceDependencyRequest = z.infer<typeof WorkspaceDependencySchema>;
export type ReplaceWorkspaceGraphRequest = z.infer<typeof ReplaceWorkspaceGraphSchema>;
export type StartWorkspaceRequest = z.infer<typeof StartWorkspaceRequestSchema>;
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
  runId?: string;
  operation?: WorkspaceRunOperationDto;
  status?: WorkspaceRunStatusDto;
}

export interface WorkspaceDto {
  id: string;
  name: string;
  description: string;
  sharedEnvProfileId: string | null;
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
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceDependencyDto {
  workspaceId: string;
  memberId: string;
  dependsOnMemberId: string;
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
  dependencies: { memberId: string; dependsOnMemberId: string }[];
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
  members: WorkspaceRunMemberDto[];
}
