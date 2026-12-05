import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { loadServerConfig, parseExecTty, parseWorkspaceDag } from '../src/config';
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

describe('DWP_EXEC_TTY switch', () => {
  it('defaults to on, but off on Windows (ConPTY is unverified)', () => {
    expect(parseExecTty(undefined, 'linux')).toBe(true);
    expect(parseExecTty('  ', 'linux')).toBe(true);
    expect(parseExecTty(undefined, 'win32')).toBe(false);
  });

  it('follows an explicit value on every platform', () => {
    for (const on of ['on', 'ON', '1', 'true', 'yes']) {
      expect(parseExecTty(on, 'win32')).toBe(true);
    }
    for (const off of ['off', 'Off', '0', 'false', ' no ']) {
      expect(parseExecTty(off, 'linux')).toBe(false);
    }
    expect(() => parseExecTty('maybe', 'linux')).toThrow(/DWP_EXEC_TTY/);
  });

  it('is part of the loaded configuration', () => {
    expect(loadServerConfig({ DWP_EXEC_TTY: 'off' }).execTty).toBe(false);
    expect(loadServerConfig({ DWP_EXEC_TTY: 'on' }).execTty).toBe(true);
  });
});

describe('GET /api/v1/health capability executions.tty', () => {
  async function features(execTty?: boolean) {
    const server = Fastify();
    server.decorate('bootId', 'test-boot');
    registerHealthRoutes(server, execTty === undefined ? undefined : { execTty });
    const response = await server.inject({ method: 'GET', url: '/api/v1/health' });
    await server.close();
    return (response.json() as { data: { features: string[] } }).data.features;
  }

  it('is announced unless the switch is off', async () => {
    expect(await features()).toContain('executions.tty');
    expect(await features(true)).toContain('executions.tty');
    expect(await features(false)).not.toContain('executions.tty');
    expect(await features(false)).toContain('terminals');
  });
});
