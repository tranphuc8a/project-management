import { z } from 'zod';
import { EnvKeySchema, EnvValueSchema } from './environments';

export const ExecutionStateSchema = z.enum([
  'pending',
  'queued',
  'starting',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'timed_out',
]);

export const OutputStreamSchema = z.enum(['stdout', 'stderr']);

const ActionNumbers = {
  timeoutMs: z.number().int().min(1).max(86_400_000).nullable().optional(),
  maxAttempts: z.number().int().min(1).max(10).optional(),
  /** TCP port the action listens on; checked by `POST /ports/preflight` before it runs. */
  port: z.number().int().min(1).max(65_535).nullable().optional(),
};

export const CreateActionSchema = z.object({
  category: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(4000).optional(),
  executable: z.string().trim().min(1).max(4096),
  args: z.array(z.string().max(8192)).max(200).optional(),
  /** Shell execution is explicit; defaults to false (executable + arguments only). */
  useShell: z.boolean().optional(),
  /** Defaults to the project working directory; must stay inside the project. */
  workingDirectory: z.string().trim().min(1).max(4096).optional(),
  moduleId: z.string().min(1).nullable().optional(),
  ...ActionNumbers,
});

export const UpdateActionSchema = CreateActionSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'At least one action field must be provided.',
);

export const RunActionRequestSchema = z.object({
  mode: z.enum(['concurrent', 'sequential']).optional(),
  /** Sequential jobs sharing a group key run one at a time, in enqueue order. */
  groupKey: z.string().trim().min(1).max(200).optional(),
  /** One-off environment values for this run (highest precedence). Never echoed back. */
  envOverrides: z.record(EnvKeySchema, EnvValueSchema).optional(),
});

export const ExecutionListQuerySchema = z.object({
  projectId: z.string().optional(),
  actionId: z.string().optional(),
  state: ExecutionStateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const ExecutionOutputQuerySchema = z.object({
  afterSeq: z.coerce.number().int().min(0).default(0),
  stream: OutputStreamSchema.optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(1000),
});

export type ExecutionStateDto = z.infer<typeof ExecutionStateSchema>;
export type OutputStreamDto = z.infer<typeof OutputStreamSchema>;
export type CreateActionRequest = z.infer<typeof CreateActionSchema>;
export type UpdateActionRequest = z.infer<typeof UpdateActionSchema>;
export type RunActionRequest = z.infer<typeof RunActionRequestSchema>;
export type ExecutionListQuery = z.infer<typeof ExecutionListQuerySchema>;
export type ExecutionOutputQuery = z.infer<typeof ExecutionOutputQuerySchema>;

export interface ExecutionCommandDto {
  executable: string;
  args: string[];
  cwd: string;
  useShell: boolean;
}

export interface ExecutionDto {
  id: string;
  projectId: string;
  actionId: string;
  actionName: string;
  /** Id of the execution this one re-runs, if any. */
  rerunOf: string | null;
  state: ExecutionStateDto;
  attempt: number;
  maxAttempts: number;
  exitCode: number | null;
  signal: string | null;
  timeoutMs: number | null;
  command: ExecutionCommandDto;
  queuedAt: number;
  startedAt: number | null;
  endedAt: number | null;
  durationMs: number | null;
}

export interface ExecutionAttemptDto {
  attempt: number;
  state: ExecutionStateDto;
  exitCode: number | null;
  signal: string | null;
  startedAt: number;
  endedAt: number | null;
}

export interface ExecutionDetailDto extends ExecutionDto {
  attempts: ExecutionAttemptDto[];
  /** Environment snapshot taken at queue time; secret values are masked as `***`. */
  environment: Record<string, string>;
}

export interface OutputEntryDto {
  seq: number;
  /** ISO 8601 timestamp. */
  at: string;
  stream: OutputStreamDto;
  text: string;
}

export interface ExecutionOutputDto {
  entries: OutputEntryDto[];
  /** True when requested output was already rotated out of the retained log. */
  truncated: boolean;
  /** Cursor for the next `afterSeq`. */
  lastSeq: number;
}

export interface ExecutionQueueDto {
  queued: ExecutionDto[];
  running: ExecutionDto[];
}

/** Realtime: topic `execution:<id>`, type `execution.state`. */
export interface ExecutionStateEventData {
  execution: ExecutionDto;
}

/** Realtime: topic `execution:<id>`, type `execution.output`. */
export interface ExecutionOutputEventData {
  executionId: string;
  entries: OutputEntryDto[];
}

/** Realtime: topic `executions`, type `executions.changed`; clients refetch lists/queue. */
export interface ExecutionsChangedEventData {
  id: string;
  projectId: string;
  state: ExecutionStateDto;
}

/** Stable `details.errorCode` of the execution routes (404/409). */
export const ExecutionErrorCodeSchema = z.enum([
  'ACTION_NOT_FOUND',
  'EXECUTION_NOT_FOUND',
  'ACTION_ALREADY_ACTIVE',
  'RERUN_NOT_ALLOWED',
]);
export type ExecutionErrorCode = z.infer<typeof ExecutionErrorCodeSchema>;
