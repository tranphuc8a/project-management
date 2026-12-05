import { z } from 'zod';

export const ApiErrorCodeSchema = z.enum([
  'VALIDATION_FAILED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'CONFIRMATION_REQUIRED',
  'PATH_NOT_ALLOWED',
  'INTERNAL_ERROR',
]);

export const ApiErrorSchema = z.object({
  code: ApiErrorCodeSchema,
  message: z.string().min(1),
  details: z.record(z.string(), z.unknown()).optional(),
  requestId: z.string().min(1),
});

export const ApiErrorResponseSchema = z.object({
  error: ApiErrorSchema,
});

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;
export type ApiError = z.infer<typeof ApiErrorSchema>;
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

/**
 * Stable `details.errorCode` of errors that have no module enum of their own (docs/04 "Mã lỗi miền"):
 * a request that failed zod validation, plus the execution and project routes. The web app
 * translates the code and keeps the English `message` only as a labelled fallback.
 */
export const ValidationErrorCodeSchema = z.enum(['REQUEST_VALIDATION_FAILED']);
export type ValidationErrorCode = z.infer<typeof ValidationErrorCodeSchema>;
