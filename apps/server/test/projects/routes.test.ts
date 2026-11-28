import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server';

const requestOrigin = 'http://127.0.0.1:5180';
const requestHost = '127.0.0.1:7800';

describe('project API routes', () => {
  let server: FastifyInstance;
  let dataDirectory: string;
  let projectPath: string;
  let outsidePath: string;
  let cookie: string;

  beforeEach(async () => {
    dataDirectory = await mkdtemp(join(tmpdir(), 'dwp-server-projects-data-'));
    projectPath = await mkdtemp(join(tmpdir(), 'dwp-server-project-'));
    outsidePath = await mkdtemp(join(tmpdir(), 'dwp-server-project-outside-'));
    await mkdir(join(projectPath, 'apps', 'demo'), { recursive: true });
    await symlink(outsidePath, join(projectPath, 'linked-outside'));
    await writeFile(
      join(projectPath, 'package.json'),
      JSON.stringify({
        name: 'route-fixture',
        scripts: {
          build: 'echo build',
          dev: "node -e \"console.log(process.env.DWP_TEST_SECRET ? 'environment-leaked' : 'environment-safe'); setInterval(() => {}, 1000)\"",
        },
      }),
    );
    server = await buildServer({
      port: 7800,
      webPort: 5180,
      devUiPorts: [],
      dataDirectory,
    });

    const session = await server.inject({
      method: 'POST',
      url: '/api/v1/session',
      headers: { host: requestHost, origin: requestOrigin },
    });
    cookie = String(session.headers['set-cookie']).split(';', 1)[0] ?? '';
  });

  afterEach(async () => {
    await server.close();
    await Promise.all([
      rm(dataDirectory, { recursive: true, force: true }),
      rm(projectPath, { recursive: true, force: true }),
      rm(outsidePath, { recursive: true, force: true }),
    ]);
  });

  async function apiRequest(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ): Promise<LightMyRequestResponse> {
    return await server.inject({
      method,
      url,
      headers: {
        host: requestHost,
        origin: requestOrigin,
        cookie,
      },
      ...(payload === undefined ? {} : { payload }),
    });
  }

  it('detects without writing, imports selected suggestions, and supports project lifecycle routes', async () => {
    const detection = await apiRequest('POST', '/api/v1/projects/detect', { path: projectPath });
    expect(detection.statusCode).toBe(200);
    expect(detection.json().data).toMatchObject({
      status: 'ready',
      name: 'route-fixture',
    });
    expect(server.projectsRuntime.repository.listProjects()).toHaveLength(0);
    const runSuggestionId = detection
      .json()
      .data.actions.find((action: { category: string }) => action.category === 'run').id as string;

    const imported = await apiRequest('POST', '/api/v1/projects/import', {
      path: projectPath,
      accept: [runSuggestionId],
    });
    expect(imported.statusCode).toBe(201);
    const project = imported.json().data.project;
    expect(imported.json().data.actions).toHaveLength(1);

    const list = await apiRequest('GET', '/api/v1/projects?search=route-fixture&limit=1');
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({
      data: [{ id: project.id, name: 'route-fixture' }],
      nextCursor: null,
    });
    const listedActions = list.json().data[0].actions as Array<Record<string, unknown>>;
    expect(listedActions).toEqual([
      {
        id: imported.json().data.actions[0].id,
        category: 'run',
        name: expect.any(String),
        port: null,
      },
    ]);
    expect(Object.keys(listedActions[0] ?? {}).sort()).toEqual(['category', 'id', 'name', 'port']);

    const renamed = await apiRequest('PATCH', `/api/v1/projects/${project.id}`, {
      name: 'renamed-project',
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().data.name).toBe('renamed-project');

    const favorite = await apiRequest('POST', `/api/v1/projects/${project.id}/favorite`, {
      value: true,
    });
    expect(favorite.json().data.favorite).toBe(true);

    const module = await apiRequest('POST', `/api/v1/projects/${project.id}/modules`, {
      name: 'Demo module',
      path: 'apps/demo',
      kind: 'service',
    });
    expect(module.statusCode).toBe(201);
    expect(module.json().data.path).toBe('apps/demo');

    const traversal = await apiRequest('POST', `/api/v1/projects/${project.id}/modules`, {
      name: 'Outside module',
      path: '../outside',
      kind: 'service',
    });
    expect(traversal.statusCode).toBe(403);
    expect(traversal.json().error.code).toBe('PATH_NOT_ALLOWED');

    const symlinkTraversal = await apiRequest('POST', `/api/v1/projects/${project.id}/modules`, {
      name: 'Symlinked module',
      path: 'linked-outside',
      kind: 'service',
    });
    expect(symlinkTraversal.statusCode).toBe(403);

    const missingConfirmation = await apiRequest('DELETE', `/api/v1/projects/${project.id}`);
    expect(missingConfirmation.statusCode).toBe(412);
    expect(missingConfirmation.json().error.code).toBe('CONFIRMATION_REQUIRED');

    const deleted = await apiRequest('DELETE', `/api/v1/projects/${project.id}`, { confirm: true });
    expect(deleted.statusCode).toBe(204);
    expect(await readFile(join(projectPath, 'package.json'), 'utf8')).toContain('route-fixture');
  });

  it('starts and cancels an imported action through authenticated routes', async () => {
    const detection = await apiRequest('POST', '/api/v1/projects/detect', { path: projectPath });
    const runSuggestionId = detection
      .json()
      .data.actions.find((action: { category: string }) => action.category === 'run').id as string;
    const imported = await apiRequest('POST', '/api/v1/projects/import', {
      path: projectPath,
      accept: [runSuggestionId],
    });
    expect(imported.statusCode).toBe(201);
    const actionId = imported.json().data.actions[0].id as string;

    const previousSecret = process.env.DWP_TEST_SECRET;
    process.env.DWP_TEST_SECRET = 'must-not-reach-project-actions';
    try {
      const started = await apiRequest('POST', `/api/v1/actions/${actionId}/run`);
      expect(started.statusCode).toBe(202);
      expect(started.json().data).toMatchObject({ actionId, state: 'queued' });
      expect(started.json().data).not.toHaveProperty('output');
      const executionId = started.json().data.id as string;

      await expect
        .poll(
          async () => {
            const response = await apiRequest('GET', `/api/v1/executions/${executionId}/output`);
            return (response.json().data.entries as Array<{ text: string }>)
              .map((entry) => entry.text)
              .join('');
          },
          { timeout: 10_000 },
        )
        .toContain('environment-safe');

      const cancelled = await apiRequest('POST', `/api/v1/executions/${executionId}/cancel`);
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json().data).toMatchObject({
        id: executionId,
        state: 'cancelled',
      });
    } finally {
      if (previousSecret === undefined) {
        delete process.env.DWP_TEST_SECRET;
      } else {
        process.env.DWP_TEST_SECRET = previousSecret;
      }
    }
  });

  it('returns typed validation and duplicate-path errors', async () => {
    const invalid = await apiRequest('POST', '/api/v1/projects/detect', { path: '' });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: expect.any(Array) },
    });

    const first = await apiRequest('POST', '/api/v1/projects/import', {
      path: projectPath,
      accept: [],
    });
    expect(first.statusCode).toBe(201);
    const duplicate = await apiRequest('POST', '/api/v1/projects', {
      name: 'duplicate',
      path: projectPath,
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe('CONFLICT');
  });
});
