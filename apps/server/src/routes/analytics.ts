import { DashboardQuerySchema, MetricsSeriesQuerySchema } from '@dwp/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendMonitoringOperationError } from '../http/monitoring-errors';
import { parseRequest } from '../http/validation';

const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) });
const ExecutionIdParamsSchema = z.object({ executionId: z.string().min(1) });

/**
 * Dashboard summaries and retained metrics. Read-only apart from `metrics/sample`, which takes
 * one more real reading; nothing here accepts a path or runs a command.
 */
export function registerAnalyticsRoutes(server: FastifyInstance): void {
  const { monitoring } = server.projectsRuntime;

  async function respond(
    request: FastifyRequest,
    reply: FastifyReply,
    work: () => Promise<unknown> | unknown,
  ): Promise<FastifyReply> {
    try {
      return reply.send({ data: await work() });
    } catch (error) {
      if (sendMonitoringOperationError(reply, request, error)) return reply;
      throw error;
    }
  }

  server.get('/api/v1/analytics/dashboard', (request, reply) => {
    const query = parseRequest(DashboardQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return respond(request, reply, () =>
      monitoring.dashboard({ recentMinutes: query.recentMinutes }),
    );
  });

  server.get('/api/v1/analytics/system', (request, reply) =>
    respond(request, reply, () => monitoring.systemSummary()),
  );

  server.get('/api/v1/analytics/metrics/series', (request, reply) => {
    const query = parseRequest(MetricsSeriesQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return respond(request, reply, () => monitoring.series(query));
  });

  server.post('/api/v1/analytics/metrics/sample', (request, reply) =>
    respond(request, reply, () => monitoring.sample()),
  );

  server.get('/api/v1/analytics/projects/:projectId', (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const query = parseRequest(DashboardQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return respond(request, reply, () =>
      monitoring.projectSummary(params.projectId, { recentMinutes: query.recentMinutes }),
    );
  });

  server.get('/api/v1/analytics/executions/:executionId', (request, reply) => {
    const params = parseRequest(ExecutionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    return respond(request, reply, () => monitoring.executionSummary(params.executionId));
  });
}
