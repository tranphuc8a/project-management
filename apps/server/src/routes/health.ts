import type { FastifyInstance } from 'fastify';
import type { ServerConfig } from '../config';

export function registerHealthRoutes(
  server: FastifyInstance,
  config?: Pick<ServerConfig, 'workspaceDag'>,
): void {
  server.get('/api/v1/health', async () => ({
    data: {
      status: 'ok',
      bootId: server.bootId,
      timestamp: Date.now(),
      // Capabilities the web client feature-detects instead of probing with failing requests.
      features: ['projects.duplicate', 'repos', 'repos.clone', 'git.advanced', 'terminals'],
      // Switches (not capabilities): the web keeps the feature on unless the field is exactly false.
      flags: { workspaceDag: config?.workspaceDag !== false },
    },
  }));
}
