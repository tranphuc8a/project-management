import type { FastifyInstance } from 'fastify';

export function registerHealthRoutes(server: FastifyInstance): void {
  server.get('/api/v1/health', async () => ({
    data: {
      status: 'ok',
      bootId: server.bootId,
      timestamp: Date.now(),
      // Capabilities the web client feature-detects instead of probing with failing requests.
      features: ['projects.duplicate', 'repos', 'repos.clone', 'git.advanced', 'terminals'],
    },
  }));
}
