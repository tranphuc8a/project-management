import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ServerConfig } from '../config';
import { sendApiError } from '../http/errors';

declare module 'fastify' {
  interface FastifyInstance {
    localSessions: Set<string>;
  }
}

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

function allowedPorts(config: ServerConfig): Set<number> {
  return new Set([config.port, config.webPort, ...config.devUiPorts]);
}

function hasTrustedHost(request: FastifyRequest, config: ServerConfig): boolean {
  const hostHeader = request.headers.host;
  if (!hostHeader) {
    return false;
  }

  const url = parseUrl(`http://${hostHeader}`);
  if (
    !url ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    !LOOPBACK_HOSTNAMES.has(url.hostname.toLowerCase())
  ) {
    return false;
  }

  const port = url.port.length > 0 ? Number(url.port) : 80;
  return allowedPorts(config).has(port);
}

function hasTrustedOrigin(request: FastifyRequest, config: ServerConfig): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) {
    return true;
  }

  const url = parseUrl(origin);
  if (
    !url ||
    url.origin !== origin ||
    url.protocol !== 'http:' ||
    !LOOPBACK_HOSTNAMES.has(url.hostname.toLowerCase())
  ) {
    return false;
  }

  const port = url.port.length > 0 ? Number(url.port) : 80;
  return allowedPorts(config).has(port);
}

function isPublicRoute(request: FastifyRequest): boolean {
  const path = request.url.split('?', 1)[0];
  return (
    (request.method === 'GET' && path === '/api/v1/health') ||
    (request.method === 'POST' && path === '/api/v1/session')
  );
}

export function registerLocalSecurity(server: FastifyInstance, config: ServerConfig): void {
  server.decorate('localSessions', new Set<string>());
  server.addHook('onRequest', async (request, reply) => {
    if (!hasTrustedHost(request, config)) {
      return sendApiError(
        reply,
        request,
        403,
        'FORBIDDEN',
        'Requests must target a loopback host.',
      );
    }

    if (!hasTrustedOrigin(request, config)) {
      return sendApiError(reply, request, 403, 'FORBIDDEN', 'The request origin is not trusted.');
    }

    if (isPublicRoute(request)) {
      return;
    }

    const token = request.cookies.dwp_session;
    if (!token || !server.localSessions.has(token)) {
      return sendApiError(reply, request, 401, 'UNAUTHORIZED', 'A local session is required.');
    }
  });
}
