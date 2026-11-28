import { z } from 'zod';
import type { ApiErrorCode } from './errors';

/**
 * Workflow contracts. A workflow is a directed acyclic graph of LOCAL nodes; there is no remote
 * target anywhere. Semantic validation (cycles, references, remote-looking properties) lives in
 * `@dwp/core` (`validateWorkflowGraph`) and runs again on the server for every save.
 */

export const WorkflowNodeIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, 'Node ids use [A-Za-z0-9_-], 1-64 characters.');

export const WorkflowNodeTypeSchema = z.enum(['action', 'script']);

export const WorkflowConditionSchema = z.union([
  z.enum(['success', 'failure', 'always']),
  z.strictObject({
    /**
     * Comparisons of `nodes.<id>.output|exitCode|status` with literals, joined by `&&`, `||`, `!`
     * and parentheses. Operators: == != < <= > >= contains. Never evaluated as code.
     */
    expression: z.string().trim().min(1).max(1000),
  }),
]);

export const WorkflowScriptSchema = z.strictObject({
  /** Executed directly, without a shell. */
  executable: z.string().trim().min(1).max(4096),
  /** `${nodes.<id>.output}` / `.exitCode` / `.status` are substituted per argument. */
  args: z.array(z.string().max(8192)).max(200).optional(),
  /** Relative to the workflow's project; must stay inside project directories. */
  workingDirectory: z.string().trim().min(1).max(4096).optional(),
});

export const WorkflowNodeSchema = z.strictObject({
  id: WorkflowNodeIdSchema,
  name: z.string().trim().min(1).max(200).optional(),
  type: WorkflowNodeTypeSchema,
  /** `type: "action"`: a saved project action. */
  actionId: z.string().trim().min(1).max(200).optional(),
  /** `type: "script"`: a user-configured local command. */
  script: WorkflowScriptSchema.optional(),
  /** Extra environment values; node references are substituted. */
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(8192)).optional(),
  timeoutMs: z.number().int().min(1).max(86_400_000).optional(),
  retry: z
    .strictObject({
      /** Total attempts, first included. */
      maxAttempts: z.number().int().min(1).max(10),
      delayMs: z.number().int().min(0).max(3_600_000).optional(),
    })
    .optional(),
  condition: WorkflowConditionSchema.optional(),
  /** A failure of this node does not fail the whole run. */
  allowFailure: z.boolean().optional(),
  /** Label for nodes meant to run side by side (they must not depend on each other). */
  parallelGroup: z.string().trim().min(1).max(100).optional(),
});

export const WorkflowEdgeSchema = z.strictObject({
  from: WorkflowNodeIdSchema,
  to: WorkflowNodeIdSchema,
});

export const WorkflowDefinitionSchema = z.strictObject({
  nodes: z.array(WorkflowNodeSchema).min(1).max(200),
  edges: z.array(WorkflowEdgeSchema).max(2000).default([]),
});

/**
 * Request bodies accept a loosely shaped definition on purpose: the server validates it with the
 * core validator, whose messages are specific (for example it names remote-target properties).
 */
export const WorkflowDefinitionInputSchema = z.looseObject({
  nodes: z.array(z.record(z.string(), z.unknown())).max(200),
  edges: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
});

const WorkflowTextFields = {
  name: z.string().trim().min(1).max(200),
  description: z.string().max(4000),
  projectId: z.string().min(1).nullable(),
  isTemplate: z.boolean(),
};

export const CreateWorkflowSchema = z.object({
  name: WorkflowTextFields.name,
  description: WorkflowTextFields.description.optional(),
  /** Project that relative script working directories resolve against. */
  projectId: WorkflowTextFields.projectId.optional(),
  isTemplate: WorkflowTextFields.isTemplate.optional(),
  definition: WorkflowDefinitionInputSchema,
});

export const UpdateWorkflowSchema = z
  .object({
    name: WorkflowTextFields.name,
    description: WorkflowTextFields.description,
    projectId: WorkflowTextFields.projectId,
    isTemplate: WorkflowTextFields.isTemplate,
    definition: WorkflowDefinitionInputSchema,
  })
  .partial()
  .refine(
    (value) => Object.keys(value).length > 0,
    'At least one workflow field must be provided.',
  );

export const WorkflowListQuerySchema = z.object({
  templates: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  projectId: z.string().min(1).optional(),
});

export const WorkflowRunStateSchema = z.enum([
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
]);

export const WorkflowNodeRunStateSchema = z.enum([
  'pending',
  'running',
  'succeeded',
  'failed',
  'skipped',
  'cancelled',
  'timed_out',
]);

export const WorkflowRunListQuerySchema = z.object({
  workflowId: z.string().min(1).optional(),
  state: WorkflowRunStateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const RunWorkflowRequestSchema = z.object({}).optional();

export type WorkflowNodeDefinitionDto = z.infer<typeof WorkflowNodeSchema>;
export type WorkflowEdgeDto = z.infer<typeof WorkflowEdgeSchema>;
export type WorkflowDefinitionDto = z.infer<typeof WorkflowDefinitionSchema>;
export type WorkflowRunStateDto = z.infer<typeof WorkflowRunStateSchema>;
export type WorkflowNodeRunStateDto = z.infer<typeof WorkflowNodeRunStateSchema>;
export type CreateWorkflowRequest = z.infer<typeof CreateWorkflowSchema>;
export type UpdateWorkflowRequest = z.infer<typeof UpdateWorkflowSchema>;
export type WorkflowListQuery = z.infer<typeof WorkflowListQuerySchema>;
export type WorkflowRunListQuery = z.infer<typeof WorkflowRunListQuerySchema>;

export interface WorkflowDto {
  id: string;
  name: string;
  description: string;
  projectId: string | null;
  isTemplate: boolean;
  definition: WorkflowDefinitionDto;
  createdAt: number;
  updatedAt: number;
}

export interface WorkflowRunDto {
  id: string;
  workflowId: string;
  /** Name at the time of the run; the run outlives its workflow. */
  workflowName: string;
  projectId: string | null;
  trigger: string;
  state: WorkflowRunStateDto;
  error: string | null;
  queuedAt: number;
  startedAt: number | null;
  endedAt: number | null;
}

/** Stable codes of `WorkflowNodeRunDto.reasonCode` / `errorCode` (the web app translates them). */
export const WORKFLOW_NODE_REASON_CODES = [
  'condition_false',
  'dependency_not_succeeded',
  'no_dependency_failed',
  'run_cancelled',
  'condition_error',
] as const;
export const WORKFLOW_NODE_ERROR_CODES = [
  'script_failed',
  'script_timed_out',
  'script_cancelled',
  'script_start_failed',
] as const;
export type WorkflowNodeReasonCodeDto = (typeof WORKFLOW_NODE_REASON_CODES)[number];
export type WorkflowNodeErrorCodeDto = (typeof WORKFLOW_NODE_ERROR_CODES)[number];

export interface WorkflowNodeRunDto {
  runId: string;
  nodeId: string;
  state: WorkflowNodeRunStateDto;
  attempts: number;
  exitCode: number | null;
  /** Execution of the last attempt (action nodes); open it for structured logs. */
  executionId: string | null;
  /** Captured stdout of the last attempt (tail, capped at 64 KiB). */
  output: string;
  /** English text of the engine's own error (script stderr is data and has no code). */
  error: string | null;
  /** Stable code of `error` when it is one of the engine's own messages; absent otherwise. */
  errorCode?: WorkflowNodeErrorCodeDto;
  /** Values of the code's wording (`detail`). */
  errorParams?: Record<string, string>;
  /** Why a node was skipped (English text). */
  reason: string | null;
  /** Stable code of `reason`; absent when the node was not skipped or the text is unknown. */
  reasonCode?: WorkflowNodeReasonCodeDto;
  reasonParams?: Record<string, string>;
  startedAt: number | null;
  endedAt: number | null;
}

export interface WorkflowRunDetailDto extends WorkflowRunDto {
  /** Snapshot of the definition that was executed. */
  definition: WorkflowDefinitionDto;
  nodes: WorkflowNodeRunDto[];
}

export interface WorkflowNodeOutputDto {
  runId: string;
  nodeId: string;
  executionId: string | null;
  state: WorkflowNodeRunStateDto;
  exitCode: number | null;
  output: string;
}

/** Realtime: topic `workflow-run:<runId>`, type `workflow.run.state`. */
export interface WorkflowRunStateEventData {
  run: WorkflowRunDto;
}

/** Realtime: topic `workflow-run:<runId>`, type `workflow.node.state`. */
export interface WorkflowNodeStateEventData {
  runId: string;
  node: WorkflowNodeRunDto;
}

/** Realtime: topic `workflows`, type `workflows.changed`; clients refetch lists. */
export interface WorkflowsChangedEventData {
  id: string;
  runId?: string;
  state?: WorkflowRunStateDto;
}

export const WorkflowValidateRequestSchema = z.object({
  definition: WorkflowDefinitionInputSchema,
});

export const WorkflowErrorCodeSchema = z.enum([
  'WORKFLOW_NOT_FOUND',
  'WORKFLOW_NAME_CONFLICT',
  'WORKFLOW_INVALID',
  'WORKFLOW_RUN_NOT_FOUND',
  'WORKFLOW_NODE_NOT_FOUND',
]);

export type WorkflowErrorCode = z.infer<typeof WorkflowErrorCodeSchema>;
export type WorkflowValidateRequest = z.infer<typeof WorkflowValidateRequestSchema>;

export const WORKFLOW_ERROR_API_CODE: Record<WorkflowErrorCode, ApiErrorCode> = {
  WORKFLOW_NOT_FOUND: 'NOT_FOUND',
  WORKFLOW_NAME_CONFLICT: 'CONFLICT',
  WORKFLOW_INVALID: 'VALIDATION_FAILED',
  WORKFLOW_RUN_NOT_FOUND: 'NOT_FOUND',
  WORKFLOW_NODE_NOT_FOUND: 'NOT_FOUND',
};

/** `POST /workflows/validate`: always 200; `valid: false` carries every problem found. */
export interface WorkflowValidationResultDto {
  valid: boolean;
  issues: { path: string; message: string }[];
}

/** Realtime topics and event types of workflows (US6). */
export const WORKFLOWS_TOPIC = 'workflows';
export const WORKFLOWS_CHANGED_EVENT = 'workflows.changed';
export const WORKFLOW_RUN_STATE_EVENT = 'workflow.run.state';
export const WORKFLOW_NODE_STATE_EVENT = 'workflow.node.state';
export const workflowRunTopic = (runId: string): string => `workflow-run:${runId}`;
