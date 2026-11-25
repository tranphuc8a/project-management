import type { FastifyInstance } from 'fastify';

export function registerHealthRoutes(server: FastifyInstance): void {
  server.get('/api/v1/health', async () => ({
    data: {
      status: 'ok',
      bootId: server.bootId,
      timestamp: Date.now(),
    },
  }));
}
