import { ImportProjectSchema, ProjectPathSchema } from '@dwp/contracts';
import type { FastifyInstance } from 'fastify';
import { sendProjectOperationError } from '../http/project-errors';
import { parseRequest } from '../http/validation';

export function registerProjectDetectionRoutes(server: FastifyInstance): void {
  const { service } = server.projectsRuntime;

  server.post('/api/v1/projects/detect', async (request, reply) => {
    const body = parseRequest(ProjectPathSchema, request.body, reply, request);
    if (!body) return reply;
    try {
      return reply.send({ data: await service.detect(body.path) });
    } catch (error) {
      if (sendProjectOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.post('/api/v1/projects/import', async (request, reply) => {
    const body = parseRequest(ImportProjectSchema, request.body, reply, request);
    if (!body) return reply;
    try {
      return reply.code(201).send({ data: await service.importProject(body) });
    } catch (error) {
      if (sendProjectOperationError(reply, request, error)) return reply;
      throw error;
    }
  });
}
