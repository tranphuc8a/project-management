import type { ApiErrorCode } from '@dwp/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';

export function sendApiError(
  reply: FastifyReply,
  request: FastifyRequest,
  statusCode: number,
  code: ApiErrorCode,
  message: string,
  details?: Record<string, unknown>,
) {
  return reply.code(statusCode).send({
    error: {
      code,
      message,
      ...(details ? { details } : {}),
      requestId: request.id,
    },
  });
}
