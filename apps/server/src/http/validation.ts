import { z } from 'zod';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';

export function parseRequest<TSchema extends z.ZodType>(
  schema: TSchema,
  value: unknown,
  reply: FastifyReply,
  request: FastifyRequest,
): z.infer<TSchema> | null {
  const result = schema.safeParse(value);
  if (!result.success) {
    sendApiError(reply, request, 400, 'VALIDATION_FAILED', 'Request validation failed.', {
      errorCode: 'REQUEST_VALIDATION_FAILED',
      issues: result.error.issues.map(({ code, path, message }) => ({ code, path, message })),
    });
    return null;
  }
  return result.data;
}
