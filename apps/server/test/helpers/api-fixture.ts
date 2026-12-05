import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionDetailDto } from '@dwp/contracts';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildServer } from '../../src/server';

const requestOrigin = 'http://127.0.0.1:5180';
const requestHost = '127.0.0.1:7800';

export const LONG_RUNNING_SCRIPT = "console.log('ready'); setInterval(() => {}, 1000);";

export interface ApiFixture {
  server: FastifyInstance;
  dataDirectory: string;
  projectPath: string;
  outsidePath: string;
  projectId: string;
  /** Headers (host, origin, session cookie) that make a request or WebSocket upgrade acceptable. */
  headers: Record<string, string>;
  api(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ): Promise<LightMyRequestResponse>;
  /** Creates a no-shell action that runs `node -e <script>` and returns its id. */
  createAction(name: string, script: string, extra?: Record<string, unknown>): Promise<string>;
  /** Polls until the execution reaches a terminal state and returns its detail. */
  waitForTerminal(executionId: string): Promise<ExecutionDetailDto>;
  /**
   * Starts a second backend on the same data directory (a "restart"): the first one keeps
   * running, so its processes look like orphans to the new one. Closed by `close()`.
   */
  reopen(): Promise<ReopenedApi>;
  close(): Promise<void>;
}

export interface ReopenedApi {
  server: FastifyInstance;
  api: ApiFixture['api'];
  headers: Record<string, string>;
}

const terminalStates = ['succeeded', 'failed', 'cancelled', 'timed_out'];

/** A server with a session cookie and one registered project (with a `sub` directory and a symlink out). */
export async function createApiFixture(
  options: {
    maxConcurrentExecutions?: number;
    metricsIntervalMs?: number;
    maxTerminalSessions?: number;
    /** `DWP_EXEC_TTY` of the backend (default: the platform default). */
    execTty?: boolean;
  } = {},
): Promise<ApiFixture> {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'dwp-server-exec-data-'));
  const projectPath = await mkdtemp(join(tmpdir(), 'dwp-server-exec-project-'));
  const outsidePath = await mkdtemp(join(tmpdir(), 'dwp-server-exec-outside-'));
  await mkdir(join(projectPath, 'sub'), { recursive: true });
  await symlink(outsidePath, join(projectPath, 'linked-outside'));
  const extraServers: FastifyInstance[] = [];
  const open = async (): Promise<ReopenedApi> => {
    const server = await buildServer({
      port: 7800,
      webPort: 5180,
      devUiPorts: [],
      dataDirectory,
      // The periodic metric sampler is off in tests; they sample on demand.
      metricsIntervalMs: 0,
      // Queue tests rely on a small limit; the production default is larger.
      maxConcurrentExecutions: 4,
      ...options,
    });
    const session = await server.inject({
      method: 'POST',
      url: '/api/v1/session',
      headers: { host: requestHost, origin: requestOrigin },
    });
    const cookie = String(session.headers['set-cookie']).split(';', 1)[0] ?? '';
    const headers = { host: requestHost, origin: requestOrigin, cookie };
    const api: ApiFixture['api'] = async (method, url, payload) =>
      await server.inject({
        method,
        url,
        headers,
        ...(payload === undefined ? {} : { payload }),
      });
    return { server, api, headers };
  };
  const { server, api, headers } = await open();

  const created = await api('POST', '/api/v1/projects', {
    name: 'exec-fixture',
    path: projectPath,
  });
  if (created.statusCode !== 201) throw new Error(`Project setup failed: ${created.body}`);
  const projectId = created.json().data.id as string;

  return {
    server,
    dataDirectory,
    projectPath,
    outsidePath,
    projectId,
    headers,
    api,
    async createAction(name, script, extra = {}) {
      const response = await api('POST', `/api/v1/projects/${projectId}/actions`, {
        category: 'run',
        name,
        executable: process.execPath,
        args: ['-e', script],
        ...extra,
      });
      if (response.statusCode !== 201) throw new Error(`Action setup failed: ${response.body}`);
      return response.json().data.id as string;
    },
    async waitForTerminal(executionId) {
      const deadline = Date.now() + 15_000;
      for (;;) {
        const response = await api('GET', `/api/v1/executions/${executionId}`);
        const detail = response.json().data as ExecutionDetailDto;
        if (terminalStates.includes(detail.state)) return detail;
        if (Date.now() > deadline)
          throw new Error(`Execution ${executionId} stuck in ${detail.state}`);
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    },
    async reopen() {
      const reopened = await open();
      extraServers.push(reopened.server);
      return reopened;
    },
    async close() {
      for (const extra of extraServers) await extra.close();
      await server.close();
      await Promise.all([
        rm(dataDirectory, { recursive: true, force: true }),
        rm(projectPath, { recursive: true, force: true }),
        rm(outsidePath, { recursive: true, force: true }),
      ]);
    },
  };
}
