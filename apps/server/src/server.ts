import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { RealtimeHub } from './realtime/hub';
import { registerRealtimeRoutes } from './realtime/routes';
import { loadServerConfig, type ServerConfig } from './config';
import { registerSessionRoutes } from './auth/session';
import { sendApiError } from './http/errors';
import { registerHealthRoutes } from './routes/health';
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
  }
}

export async function buildServer(overrides: Partial<ServerConfig> = {}): Promise<FastifyInstance> {
  const config = { ...loadServerConfig(), ...overrides };
  const server = Fastify({
    logger: { level: process.env.DWP_LOG_LEVEL ?? 'info' },
    genReqId: () => randomUUID(),
  });

  await server.register(cookie);
  await server.register(websocket);
  server.decorate('bootId', randomUUID());
  server.decorate('realtimeHub', new RealtimeHub());

  registerLocalSecurity(server, config);
  registerHealthRoutes(server);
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
