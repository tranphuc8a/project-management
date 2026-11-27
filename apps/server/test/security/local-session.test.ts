import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server';
import type { FastifyInstance } from 'fastify';

describe('local session security', () => {
  let server: FastifyInstance;
  let dataDirectory: string;

  beforeEach(async () => {
    dataDirectory = await mkdtemp(join(tmpdir(), 'dwp-server-security-'));
    server = await buildServer({
      port: 7800,
      webPort: 5180,
      devUiPorts: [],
      dataDirectory,
    });
  });

  afterEach(async () => {
    await server.close();
    await rm(dataDirectory, { recursive: true, force: true });
  });

  it('creates a strict HttpOnly cookie from a trusted loopback origin', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/session',
      headers: {
        host: '127.0.0.1:7800',
        origin: 'http://127.0.0.1:5180',
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.headers['set-cookie']).toContain('HttpOnly');
    expect(response.headers['set-cookie']).toContain('SameSite=Strict');
  });

  it('rejects a non-loopback Host with a typed forbidden error', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/session',
      headers: {
        host: 'portal.example:7800',
        origin: 'http://127.0.0.1:5180',
      },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      error: {
        code: 'FORBIDDEN',
        requestId: expect.any(String),
      },
    });
  });

  it('rejects an untrusted Origin and requires a session cookie for host APIs', async () => {
    const untrustedOrigin = await server.inject({
      method: 'POST',
      url: '/api/v1/session',
      headers: {
        host: '127.0.0.1:7800',
        origin: 'https://attacker.example',
      },
    });
    const unauthenticatedRequest = await server.inject({
      method: 'GET',
      url: '/api/v1/projects',
      headers: {
        host: '127.0.0.1:7800',
        origin: 'http://127.0.0.1:5180',
      },
    });

    expect(untrustedOrigin.statusCode).toBe(403);
    expect(unauthenticatedRequest.statusCode).toBe(401);
    expect(unauthenticatedRequest.json()).toMatchObject({
      error: {
        code: 'UNAUTHORIZED',
        requestId: expect.any(String),
      },
    });
  });

  it('accepts a created local session for subsequent host requests', async () => {
    const session = await server.inject({
      method: 'POST',
      url: '/api/v1/session',
      headers: {
        host: '127.0.0.1:7800',
        origin: 'http://127.0.0.1:5180',
      },
    });
    const cookie = String(session.headers['set-cookie']).split(';', 1)[0];
    const authorizedRequest = await server.inject({
      method: 'GET',
      url: '/api/v1/projects',
      headers: {
        host: '127.0.0.1:7800',
        origin: 'http://127.0.0.1:5180',
        cookie,
      },
    });

    expect(authorizedRequest.statusCode).toBe(200);
    expect(authorizedRequest.json()).toMatchObject({
      data: [],
      nextCursor: null,
    });
  });
});
