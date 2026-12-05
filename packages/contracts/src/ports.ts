import { z } from 'zod';
import type { ApiErrorCode } from './errors';
import type { ProcessStatusDto } from './processes';

export const PortNumberSchema = z.number().int().min(1).max(65_535);

export const PortParamSchema = z.object({
  port: z.coerce.number().int().min(1).max(65_535),
});

export const PortListQuerySchema = z.object({
  /** Free text matched against the owner command and the port number. */
  query: z.string().trim().max(200).optional(),
});

export const PortSuggestQuerySchema = z.object({
  count: z.coerce.number().int().min(1).max(10).default(3),
});

export const CreatePortBindingSchema = z.object({
  projectId: z.string().min(1),
  /** Omit for a project-wide binding. */
  actionId: z.string().min(1).nullable().optional(),
  port: PortNumberSchema,
  label: z.string().trim().max(100).optional(),
});

export const UpdatePortBindingSchema = z
  .object({
    port: PortNumberSchema.optional(),
    label: z.string().trim().max(100).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'At least one binding field must be provided.');

export const PortBindingListQuerySchema = z.object({
  projectId: z.string().optional(),
  actionId: z.string().optional(),
  port: z.coerce.number().int().min(1).max(65_535).optional(),
});

export const PortPreflightRequestSchema = z.object({
  actionId: z.string().min(1),
  /** Overrides the port configured for the action (for example when the user typed another one). */
  port: PortNumberSchema.optional(),
});

export const PortErrorCodeSchema = z.enum([
  'INVALID_PORT',
  'BINDING_NOT_FOUND',
  'BINDING_TARGET_NOT_FOUND',
  'BINDING_CONFLICT',
]);

export type CreatePortBindingRequest = z.infer<typeof CreatePortBindingSchema>;
export type UpdatePortBindingRequest = z.infer<typeof UpdatePortBindingSchema>;
export type PortBindingListQuery = z.infer<typeof PortBindingListQuerySchema>;
export type PortPreflightRequest = z.infer<typeof PortPreflightRequestSchema>;
export type PortSuggestQuery = z.infer<typeof PortSuggestQuerySchema>;
export type PortErrorCode = z.infer<typeof PortErrorCodeSchema>;

export const PORT_ERROR_API_CODE: Record<PortErrorCode, ApiErrorCode> = {
  INVALID_PORT: 'VALIDATION_FAILED',
  BINDING_NOT_FOUND: 'NOT_FOUND',
  BINDING_TARGET_NOT_FOUND: 'NOT_FOUND',
  BINDING_CONFLICT: 'CONFLICT',
};

export interface PortBindingDto {
  id: string;
  projectId: string;
  actionId: string | null;
  port: number;
  label: string;
  createdAt: number;
  updatedAt: number;
}

/** Who holds a port. `managed` is derived from process identity, never from the port itself. */
export interface PortOwnerDto {
  pid: number;
  command: string;
  args: string[];
  startTicks: number | null;
  user: string | null;
  status: ProcessStatusDto;
  managed: boolean;
  executionId: string | null;
  projectId: string | null;
  actionId: string | null;
}

export interface PortListenerDto {
  port: number;
  address: string;
  family: 'tcp4' | 'tcp6';
  pid: number | null;
  /** Null when the owner could not be resolved (insufficient permission or the process just exited). */
  owner: PortOwnerDto | null;
  bindings: PortBindingDto[];
}

export interface PortListDto {
  listeners: PortListenerDto[];
  /** Processes whose descriptors could not be read; some owners may be unknown. */
  unreadableProcesses: number;
}

export interface PortCheckDto {
  port: number;
  available: boolean;
  owner: PortOwnerDto | null;
  /** The port is occupied but the owner is not visible to the backend user. */
  ownerUnknown: boolean;
  bindings: PortBindingDto[];
}

export interface PortSuggestionsDto {
  port: number;
  suggestions: number[];
}

export interface PortPreflightDto {
  actionId: string;
  /** The port that was checked; null when the action has no port to check. */
  port: number | null;
  source: 'request' | 'action' | 'binding' | 'none';
  conflict: boolean;
  owner: PortOwnerDto | null;
  ownerUnknown: boolean;
  /** Up to three nearby free ports not bound to another project or action. The owner is never stopped. */
  suggestions: number[];
}
