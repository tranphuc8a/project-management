import { EXECUTION_TTY_FEATURE } from '@dwp/contracts';
import type { FastifyInstance } from 'fastify';
import type { ServerConfig } from '../config';

export function registerHealthRoutes(
  server: FastifyInstance,
  config?: Pick<ServerConfig, 'workspaceDag' | 'execTty'>,
): void {
  server.get('/api/v1/health', async () => ({
    data: {
      status: 'ok',
      bootId: server.bootId,
      timestamp: Date.now(),
      // Capabilities the web client feature-detects instead of probing with failing requests.
      features: [
        'projects.duplicate',
        'repos',
        'repos.clone',
        'git.advanced',
        'terminals',
        // Only while `tty` runs are really available (`DWP_EXEC_TTY`); the web hides the option otherwise.
        ...(config?.execTty === false ? [] : [EXECUTION_TTY_FEATURE]),
      ],
      // Switches (not capabilities): the web keeps the feature on unless the field is exactly false.
      flags: { workspaceDag: config?.workspaceDag !== false },
    },
  }));
}
