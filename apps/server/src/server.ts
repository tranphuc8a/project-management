import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createProjectsRuntime, type ExecutionEvent, type ProjectsRuntime } from '@dwp/modules';
import { RealtimeHub } from './realtime/hub';
import { registerRealtimeRoutes } from './realtime/routes';
import { loadServerConfig, type ServerConfig } from './config';
import { registerSessionRoutes } from './auth/session';
import { sendApiError } from './http/errors';
import { toExecutionDto, toOutputEntryDto } from './http/execution-dto';
import { registerHealthRoutes } from './routes/health';
import { registerProjectRoutes } from './routes/projects';
import { registerProjectDetectionRoutes } from './routes/detect';
import { registerActionRoutes } from './routes/actions';
import { registerExecutionRoutes } from './routes/executions';
import { registerLocalSecurity } from './plugins/security';

function hasValidationError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'validation' in error &&
    error.validation !== undefined
  );
}

function getErrorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}

declare module 'fastify' {
  interface FastifyInstance {
    bootId: string;
    realtimeHub: RealtimeHub;
    projectsRuntime: ProjectsRuntime;
  }
}

export async function buildServer(overrides: Partial<ServerConfig> = {}): Promise<FastifyInstance> {
  const config = { ...loadServerConfig(), ...overrides };
  const server = Fastify({
    logger: { level: process.env.DWP_LOG_LEVEL ?? 'info' },
    genReqId: () => randomUUID(),
  });
  const realtimeHub = new RealtimeHub();
  const publishExecutionEvent = (event: ExecutionEvent): void => {
    try {
      if (event.type === 'state') {
        const execution = toExecutionDto(event.execution);
        realtimeHub.publish(`execution:${execution.id}`, 'execution.state', { execution });
        realtimeHub.publish('executions', 'executions.changed', {
          id: execution.id,
          projectId: execution.projectId,
          state: execution.state,
        });
      } else {
        realtimeHub.publish(`execution:${event.executionId}`, 'execution.output', {
          executionId: event.executionId,
          entries: event.entries.map(toOutputEntryDto),
        });
      }
    } catch (error) {
      // A failing realtime listener must never break execution bookkeeping.
      server.log.warn({ errorName: getErrorName(error) }, 'Publishing an execution event failed.');
    }
  };
  const projectsRuntime = createProjectsRuntime(join(config.dataDirectory, 'app.db'), {
    logDirectory: join(config.dataDirectory, 'logs'),
    publish: publishExecutionEvent,
  });

  await server.register(cookie);
  await server.register(websocket);
  server.decorate('bootId', randomUUID());
  server.decorate('realtimeHub', realtimeHub);
  server.decorate('projectsRuntime', projectsRuntime);
  server.addHook('onClose', async () => {
    // Stop running processes and flush logs before the database they report to goes away.
    await projectsRuntime.executions.close();
    projectsRuntime.database.close();
  });

  registerLocalSecurity(server, config);
  registerHealthRoutes(server);
  registerProjectRoutes(server);
  registerProjectDetectionRoutes(server);
  registerActionRoutes(server);
  registerExecutionRoutes(server);
  await registerSessionRoutes(server);
  registerRealtimeRoutes(server);

  server.setNotFoundHandler((request, reply) =>
    sendApiError(reply, request, 404, 'NOT_FOUND', 'The requested resource was not found.'),
  );
  server.setErrorHandler((error, request, reply) => {
    const validationError = hasValidationError(error);
    request.log.error({ errorName: getErrorName(error), requestId: request.id }, 'Request failed.');
    const statusCode = validationError ? 400 : 500;
    const code = validationError ? 'VALIDATION_FAILED' : 'INTERNAL_ERROR';
    const message = validationError ? 'Request validation failed.' : 'An internal error occurred.';
    return sendApiError(reply, request, statusCode, code, message);
  });

  return server;
}
