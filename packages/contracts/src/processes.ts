import { z } from 'zod';
import type { ApiErrorCode } from './errors';

/**
 * managed   - started by this portal and still controlled by the running backend (or a descendant).
 * orphan    - started by the portal, still alive, but no execution of the running backend owns it.
 * lost      - recorded as running by an earlier backend; the process is gone or its pid was reused.
 * unmanaged - everything else on the machine; never stopped without explicit acknowledgement.
 */
export const ProcessStatusSchema = z.enum(['managed', 'orphan', 'lost', 'unmanaged']);

export const ProcessScopeSchema = z.enum(['portal', 'all']);

export const ProcessPidParamSchema = z.object({
  pid: z.coerce.number().int().min(1).max(4_194_304),
});

export const ProcessListQuerySchema = z.object({
  /** `portal` lists managed, orphan and lost processes; `all` adds every unmanaged process. */
  scope: ProcessScopeSchema.default('portal'),
  query: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

export const StopProcessRequestSchema = z.object({
  /** Required (`true`) to stop a process the portal does not manage. */
  acknowledged: z.boolean().optional(),
  /** The `startTicks` shown to the user; the stop is refused when the pid now has another identity. */
  expectedStartTicks: z.number().int().min(0).optional(),
});

export const ProcessErrorCodeSchema = z.enum([
  'ACKNOWLEDGEMENT_REQUIRED',
  'PROCESS_NOT_FOUND',
  'IDENTITY_MISMATCH',
  'PROTECTED_PROCESS',
]);

export type ProcessStatusDto = z.infer<typeof ProcessStatusSchema>;
export type ProcessScope = z.infer<typeof ProcessScopeSchema>;
export type ProcessListQuery = z.infer<typeof ProcessListQuerySchema>;
export type StopProcessRequest = z.infer<typeof StopProcessRequestSchema>;
export type ProcessErrorCode = z.infer<typeof ProcessErrorCodeSchema>;

/** Suggested mapping of process error codes onto the REST error envelope. */
export const PROCESS_ERROR_API_CODE: Record<ProcessErrorCode, ApiErrorCode> = {
  ACKNOWLEDGEMENT_REQUIRED: 'CONFIRMATION_REQUIRED',
  PROCESS_NOT_FOUND: 'NOT_FOUND',
  IDENTITY_MISMATCH: 'CONFLICT',
  PROTECTED_PROCESS: 'FORBIDDEN',
};

export interface ProcessDto {
  pid: number;
  /** Null for a `lost` process (no live process to read). */
  ppid: number | null;
  /** Exact identity component; send it back as `expectedStartTicks` when stopping. */
  startTicks: number | null;
  /** Epoch milliseconds; approximate for live processes (derived from boot time). */
  startedAt: number;
  name: string;
  command: string;
  args: string[];
  user: string | null;
  status: ProcessStatusDto;
  /** True for `managed` and `orphan` (identity matches what the portal recorded). */
  managed: boolean;
  executionId: string | null;
  projectId: string | null;
  actionId: string | null;
  /** For a descendant of a managed/orphan process: the pid of that root. Null for roots. */
  rootPid: number | null;
  /** Distance from the managed root (0 for roots and unmanaged processes). */
  depth: number;
  /** Kernel state letter (`S`, `R`, ...); null for `lost`. */
  kernelState: string | null;
  cpuTimeMs: number | null;
  rssBytes: number | null;
  threads: number | null;
  /** Why a `lost` process could not be adopted. */
  lostReason: string | null;
  /** True for the backend itself, its ancestors and pid 1: shown, but never stoppable. */
  protected: boolean;
}

export interface ProcessDetailDto extends ProcessDto {
  /** The process and its descendants, pre-order. */
  tree: ProcessDto[];
  /** Stopping needs `acknowledged: true` in the request. */
  requiresAcknowledgement: boolean;
}

export interface ProcessListDto {
  processes: ProcessDto[];
  /** True when `limit` cut the list. */
  truncated: boolean;
}

export interface StopProcessResultDto {
  pid: number;
  /** Classification at the moment of the request. */
  status: ProcessStatusDto;
  outcome: 'stopped' | 'already_exited';
  /** `execution_cancel` goes through the execution (state becomes cancelled); `terminate` signals the tree. */
  method: 'execution_cancel' | 'terminate';
  executionId: string | null;
  signalled: number[];
  killed: number[];
  survivors: number[];
}
