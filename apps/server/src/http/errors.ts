import type { ApiErrorCode } from '@dwp/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';

export function sendApiError(
  reply: FastifyReply,
  request: FastifyRequest,
  statusCode: number,
  code: ApiErrorCode,
  message: string,
) {
  return reply.code(statusCode).send({
    error: {
      code,
      message,
      requestId: request.id,
    },
  });
}
