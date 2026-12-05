import { Readable } from 'node:stream';
import { ExecutionListQuerySchema, ExecutionOutputQuerySchema } from '@dwp/contracts';
import type { ExecutionListOptions } from '@dwp/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { toExecutionDetailDto, toExecutionDto, toOutputEntryDto } from '../http/execution-dto';
import { sendExecutionOperationError } from '../http/execution-errors';
import { sendApiError } from '../http/errors';
import { parseRequest } from '../http/validation';

const ExecutionIdParamsSchema = z.object({ id: z.string().min(1) });

function sendMissingExecution(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return sendApiError(reply, request, 404, 'NOT_FOUND', 'The execution was not found.');
}

export function registerExecutionRoutes(server: FastifyInstance): void {
  const { executions } = server.projectsRuntime;

  server.get('/api/v1/executions', async (request, reply) => {
    const query = parseRequest(ExecutionListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    const options: ExecutionListOptions = {
      limit: query.limit + 1,
      offset: query.offset,
      ...(query.projectId === undefined ? {} : { projectId: query.projectId }),
      ...(query.actionId === undefined ? {} : { actionId: query.actionId }),
      ...(query.state === undefined ? {} : { state: query.state }),
    };
    const records = executions.list(options);
    const hasNextPage = records.length > query.limit;
    return reply.send({
      data: records.slice(0, query.limit).map(toExecutionDto),
      nextCursor: hasNextPage ? String(query.offset + query.limit) : null,
    });
  });

  // Registered before `/executions/:id` so the fixed segment is never read as an id.
  server.get('/api/v1/executions/queue', async (_request, reply) => {
    const { queued, running } = executions.queue();
    return reply.send({
      data: { queued: queued.map(toExecutionDto), running: running.map(toExecutionDto) },
    });
  });

  server.get('/api/v1/executions/:id', async (request, reply) => {
    const params = parseRequest(ExecutionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const record = executions.get(params.id);
    if (!record) return sendMissingExecution(reply, request);
    return reply.send({ data: toExecutionDetailDto(record, executions.attempts(record.id)) });
  });

  server.get('/api/v1/executions/:id/output', async (request, reply) => {
    const params = parseRequest(ExecutionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const query = parseRequest(ExecutionOutputQuerySchema, request.query, reply, request);
    if (!query) return reply;
    try {
      const result = await executions.readOutput(params.id, {
        afterSeq: query.afterSeq,
        limit: query.limit,
        ...(query.stream === undefined ? {} : { stream: query.stream }),
      });
      return reply.send({
        data: {
          entries: result.entries.map(toOutputEntryDto),
          truncated: result.truncated,
          lastSeq: result.lastSeq,
        },
      });
    } catch (error) {
      if (sendExecutionOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.get('/api/v1/executions/:id/log', async (request, reply) => {
    const params = parseRequest(ExecutionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    try {
      const text = executions.streamLogText(params.id);
      return reply
        .header('content-type', 'text/plain; charset=utf-8')
        .header('content-disposition', `attachment; filename="execution-${params.id}.log"`)
        .send(Readable.from(text, { objectMode: false }));
    } catch (error) {
      if (sendExecutionOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.post('/api/v1/executions/:id/cancel', async (request, reply) => {
    const params = parseRequest(ExecutionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    try {
      const record = await executions.cancel(params.id);
      return reply.send({ data: toExecutionDetailDto(record, executions.attempts(record.id)) });
    } catch (error) {
      if (sendExecutionOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.post('/api/v1/executions/:id/rerun', async (request, reply) => {
    const params = parseRequest(ExecutionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    try {
      return reply.code(202).send({ data: toExecutionDto(executions.rerun(params.id)) });
    } catch (error) {
      if (sendExecutionOperationError(reply, request, error)) return reply;
      throw error;
    }
  });
}
