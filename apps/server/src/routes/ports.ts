import {
  CreatePortBindingSchema,
  PortBindingListQuerySchema,
  PortListQuerySchema,
  PortParamSchema,
  PortPreflightRequestSchema,
  PortSuggestQuerySchema,
  UpdatePortBindingSchema,
} from '@dwp/contracts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sendPortOperationError } from '../http/port-errors';
import { parseRequest } from '../http/validation';

const BindingIdParamsSchema = z.object({ id: z.string().min(1) });

export function registerPortRoutes(server: FastifyInstance): void {
  const { ports } = server.projectsRuntime;

  // The fixed `/ports/bindings` and `/ports/preflight` segments are registered before
  // `/ports/:port` so they are never read as a port number.
  server.get('/api/v1/ports/bindings', async (request, reply) => {
    const query = parseRequest(PortBindingListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return reply.send({
      data: ports.listBindings({
        ...(query.projectId === undefined ? {} : { projectId: query.projectId }),
        ...(query.actionId === undefined ? {} : { actionId: query.actionId }),
        ...(query.port === undefined ? {} : { port: query.port }),
      }),
    });
  });

  server.post('/api/v1/ports/bindings', async (request, reply) => {
    const body = parseRequest(CreatePortBindingSchema, request.body, reply, request);
    if (!body) return reply;
    try {
      return reply.code(201).send({ data: ports.createBinding(body) });
    } catch (error) {
      if (sendPortOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.patch('/api/v1/ports/bindings/:id', async (request, reply) => {
    const params = parseRequest(BindingIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(UpdatePortBindingSchema, request.body, reply, request);
    if (!body) return reply;
    try {
      return reply.send({ data: ports.updateBinding(params.id, body) });
    } catch (error) {
      if (sendPortOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.delete('/api/v1/ports/bindings/:id', async (request, reply) => {
    const params = parseRequest(BindingIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    try {
      ports.deleteBinding(params.id);
      return reply.code(204).send();
    } catch (error) {
      if (sendPortOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.post('/api/v1/ports/preflight', async (request, reply) => {
    const body = parseRequest(PortPreflightRequestSchema, request.body, reply, request);
    if (!body) return reply;
    try {
      // Observes only: a conflicting owner is reported, never stopped.
      return reply.send({
        data: await ports.preflight({
          actionId: body.actionId,
          ...(body.port === undefined ? {} : { port: body.port }),
        }),
      });
    } catch (error) {
      if (sendPortOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.get('/api/v1/ports', async (request, reply) => {
    const query = parseRequest(PortListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    try {
      return reply.send({
        data: await ports.list(query.query === undefined ? {} : { query: query.query }),
      });
    } catch (error) {
      if (sendPortOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.get('/api/v1/ports/:port', async (request, reply) => {
    const params = parseRequest(PortParamSchema, request.params, reply, request);
    if (!params) return reply;
    try {
      return reply.send({ data: await ports.check(params.port) });
    } catch (error) {
      if (sendPortOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.get('/api/v1/ports/:port/suggest', async (request, reply) => {
    const params = parseRequest(PortParamSchema, request.params, reply, request);
    if (!params) return reply;
    const query = parseRequest(PortSuggestQuerySchema, request.query, reply, request);
    if (!query) return reply;
    try {
      return reply.send({ data: await ports.suggest(params.port, query.count) });
    } catch (error) {
      if (sendPortOperationError(reply, request, error)) return reply;
      throw error;
    }
  });
}
