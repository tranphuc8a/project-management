import {
  ProcessListQuerySchema,
  ProcessPidParamSchema,
  StopProcessRequestSchema,
} from '@dwp/contracts';
import type { FastifyInstance } from 'fastify';
import { sendApiError } from '../http/errors';
import { sendProcessOperationError } from '../http/process-errors';
import { parseRequest } from '../http/validation';

export function registerProcessRoutes(server: FastifyInstance): void {
  const { processes } = server.projectsRuntime;

  server.get('/api/v1/processes', async (request, reply) => {
    const query = parseRequest(ProcessListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    try {
      return reply.send({
        data: await processes.list({
          scope: query.scope,
          limit: query.limit,
          ...(query.query === undefined ? {} : { query: query.query }),
        }),
      });
    } catch (error) {
      if (sendProcessOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.get('/api/v1/processes/:pid', async (request, reply) => {
    const params = parseRequest(ProcessPidParamSchema, request.params, reply, request);
    if (!params) return reply;
    try {
      const detail = await processes.detail(params.pid);
      if (!detail) {
        return sendApiError(reply, request, 404, 'NOT_FOUND', 'The process was not found.', {
          errorCode: 'PROCESS_NOT_FOUND',
          pid: params.pid,
        });
      }
      return reply.send({ data: detail });
    } catch (error) {
      if (sendProcessOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.post('/api/v1/processes/:pid/stop', async (request, reply) => {
    const params = parseRequest(ProcessPidParamSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(StopProcessRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    try {
      const result = await processes.stop(params.pid, {
        ...(body.acknowledged === undefined ? {} : { acknowledged: body.acknowledged }),
        ...(body.expectedStartTicks === undefined
          ? {}
          : { expectedStartTicks: body.expectedStartTicks }),
      });
      return reply.send({ data: result });
    } catch (error) {
      if (sendProcessOperationError(reply, request, error)) return reply;
      throw error;
    }
  });
}
