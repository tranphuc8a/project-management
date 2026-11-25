import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

export async function registerSessionRoutes(server: FastifyInstance): Promise<void> {
  server.post('/api/v1/session', async (_request, reply) => {
    const token = randomBytes(32).toString('base64url');
    server.localSessions.add(token);

    return reply
      .setCookie('dwp_session', token, {
        httpOnly: true,
        path: '/',
        sameSite: 'strict',
        secure: false,
      })
      .code(201)
      .send({ data: { authenticated: true } });
  });
}
