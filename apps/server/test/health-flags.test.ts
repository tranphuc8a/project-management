import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { loadServerConfig, parseWorkspaceDag } from '../src/config';
import { registerHealthRoutes } from '../src/routes/health';

describe('DWP_WORKSPACE_DAG switch', () => {
  it('is on unless the variable turns it off', () => {
    for (const on of [undefined, '', ' ', '1', 'true', 'ON', 'yes']) {
      expect(parseWorkspaceDag(on)).toBe(true);
    }
    for (const off of ['0', 'false', 'Off', ' no ']) {
      expect(parseWorkspaceDag(off)).toBe(false);
    }
    expect(() => parseWorkspaceDag('maybe')).toThrow(/DWP_WORKSPACE_DAG/);
  });

  it('is part of the loaded configuration', () => {
    expect(loadServerConfig({}).workspaceDag).toBe(true);
    expect(loadServerConfig({ DWP_WORKSPACE_DAG: '0' }).workspaceDag).toBe(false);
  });
});

describe('GET /api/v1/health flags', () => {
  async function health(workspaceDag?: boolean) {
    const server = Fastify();
    server.decorate('bootId', 'test-boot');
    registerHealthRoutes(server, workspaceDag === undefined ? undefined : { workspaceDag });
    const response = await server.inject({ method: 'GET', url: '/api/v1/health' });
    await server.close();
    return (response.json() as { data: { flags: { workspaceDag: boolean } } }).data;
  }

  it('announces the Workspace DAG canvas as on by default', async () => {
    expect((await health()).flags).toEqual({ workspaceDag: true });
    expect((await health(true)).flags).toEqual({ workspaceDag: true });
  });

  it('announces it as off when the switch is off', async () => {
    expect((await health(false)).flags).toEqual({ workspaceDag: false });
  });
});
