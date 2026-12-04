import type {
  PortBindingDto,
  PortCheckDto,
  PortListDto,
  PortPreflightDto,
  PortSuggestionsDto,
  ProjectActionDto,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiFixture, LONG_RUNNING_SCRIPT, type ApiFixture } from '../helpers/api-fixture';
import { killTcpListeners, pickFreePort, spawnTcpListener } from '../helpers/tcp-listener';

async function waitFor(condition: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition.');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('port API routes', () => {
  let fixture: ApiFixture;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    await killTcpListeners();
    await fixture.close();
  });

  const check = async (port: number) =>
    (await api('GET', `/api/v1/ports/${port}`)).json().data as PortCheckDto;

  describe('inspecting ports', () => {
    it('lists a real listener with its owner and reports it as unavailable', async () => {
      const listener = await spawnTcpListener();

      const list = (await api('GET', `/api/v1/ports?query=${listener.port}`)).json()
        .data as PortListDto;
      const entry = list.listeners.find((candidate) => candidate.port === listener.port);
      expect(entry).toMatchObject({ address: '127.0.0.1', family: 'tcp4', pid: listener.pid });
      expect(entry?.owner).toMatchObject({
        pid: listener.pid,
        status: 'unmanaged',
        managed: false,
        executionId: null,
      });
      expect(entry?.owner?.command).toContain('node');

      const result = await check(listener.port);
      expect(result).toMatchObject({
        port: listener.port,
        available: false,
        ownerUnknown: false,
        bindings: [],
      });
      expect(result.owner?.pid).toBe(listener.pid);
    });

    it('reports a free port as available and a closed listener as available again', async () => {
      const free = await pickFreePort();
      expect(await check(free)).toMatchObject({ port: free, available: true, owner: null });

      const listener = await spawnTcpListener();
      expect((await check(listener.port)).available).toBe(false);
      listener.child.kill('SIGKILL');
      await waitFor(async () => (await check(listener.port)).available);
    });

    it('suggests the nearest free ports, never the occupied one', async () => {
      const listener = await spawnTcpListener();
      const result = (await api('GET', `/api/v1/ports/${listener.port}/suggest?count=4`)).json()
        .data as PortSuggestionsDto;
      expect(result.port).toBe(listener.port);
      expect(result.suggestions).toHaveLength(4);
      expect(new Set(result.suggestions).size).toBe(4);
      expect(result.suggestions).not.toContain(listener.port);
      for (const port of result.suggestions) {
        expect(port).toBeGreaterThanOrEqual(1024);
        expect((await check(port)).available).toBe(true);
      }
      expect(listener.alive()).toBe(true);
    });

    it('rejects invalid port numbers and counts', async () => {
      for (const url of [
        '/api/v1/ports/0',
        '/api/v1/ports/65536',
        '/api/v1/ports/abc',
        '/api/v1/ports/3000/suggest?count=0',
        '/api/v1/ports/3000/suggest?count=11',
      ]) {
        const response = await api('GET', url);
        expect(response.statusCode, url).toBe(400);
        expect(response.json().error.code).toBe('VALIDATION_FAILED');
      }
    });

    it('requires the local session', async () => {
      const response = await fixture.server.inject({ method: 'GET', url: '/api/v1/ports' });
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.statusCode).toBeLessThan(500);
    });
  });

  describe('action ports', () => {
    it('stores, validates and clears the port of an action', async () => {
      const actionId = await fixture.createAction('serve', "console.log('x')", { port: 4321 });
      const created = (await api('GET', `/api/v1/projects/${fixture.projectId}/actions`)).json()
        .data as ProjectActionDto[];
      expect(created.find((action) => action.id === actionId)?.port).toBe(4321);

      const withoutPort = await fixture.createAction('plain', "console.log('x')");
      const plain = (await api('GET', `/api/v1/projects/${fixture.projectId}/actions`)).json()
        .data as ProjectActionDto[];
      expect(plain.find((action) => action.id === withoutPort)?.port).toBeNull();

      const updated = await api('PATCH', `/api/v1/actions/${actionId}`, { port: 4400 });
      expect(updated.statusCode).toBe(200);
      expect(updated.json().data.port).toBe(4400);
      const untouched = await api('PATCH', `/api/v1/actions/${actionId}`, { name: 'renamed' });
      expect(untouched.json().data).toMatchObject({ name: 'renamed', port: 4400 });
      const cleared = await api('PATCH', `/api/v1/actions/${actionId}`, { port: null });
      expect(cleared.json().data.port).toBeNull();

      for (const port of [0, 65_536, 1.5, '80']) {
        const response = await api('PATCH', `/api/v1/actions/${actionId}`, { port });
        expect(response.statusCode, String(port)).toBe(400);
      }
      const invalidCreate = await api('POST', `/api/v1/projects/${fixture.projectId}/actions`, {
        category: 'run',
        name: 'bad',
        executable: process.execPath,
        port: 70_000,
      });
      expect(invalidCreate.statusCode).toBe(400);
    });
  });

  describe('preflight', () => {
    it('reports no conflict for a free port and for an action without a port', async () => {
      const free = await pickFreePort();
      const actionId = await fixture.createAction('serve', "console.log('x')", { port: free });
      const ok = (await api('POST', '/api/v1/ports/preflight', { actionId })).json()
        .data as PortPreflightDto;
      expect(ok).toMatchObject({
        actionId,
        port: free,
        source: 'action',
        conflict: false,
        owner: null,
        suggestions: [],
      });

      const noPort = await fixture.createAction('plain', "console.log('x')");
      const none = (await api('POST', '/api/v1/ports/preflight', { actionId: noPort })).json()
        .data as PortPreflightDto;
      expect(none).toMatchObject({ port: null, source: 'none', conflict: false });
    });

    it('reports the owner and free alternatives of a busy port without stopping the owner', async () => {
      const listener = await spawnTcpListener();
      const actionId = await fixture.createAction('serve', "console.log('x')", {
        port: listener.port,
      });

      const response = await api('POST', '/api/v1/ports/preflight', { actionId });
      expect(response.statusCode).toBe(200);
      const data = response.json().data as PortPreflightDto;
      expect(data).toMatchObject({
        actionId,
        port: listener.port,
        source: 'action',
        conflict: true,
        ownerUnknown: false,
      });
      expect(data.owner).toMatchObject({ pid: listener.pid, status: 'unmanaged', managed: false });
      expect(data.suggestions).toHaveLength(3);
      expect(new Set(data.suggestions).size).toBe(3);
      expect(data.suggestions).not.toContain(listener.port);
      for (const port of data.suggestions) expect((await check(port)).available).toBe(true);

      // Nothing was stopped, and asking again still reports the same owner.
      expect(listener.alive()).toBe(true);
      const again = (await api('POST', '/api/v1/ports/preflight', { actionId })).json()
        .data as PortPreflightDto;
      expect(again.conflict).toBe(true);
      expect(again.owner?.pid).toBe(listener.pid);
    });

    it('lets the request override the action port and honours bindings', async () => {
      const listener = await spawnTcpListener();
      const free = await pickFreePort();
      const actionId = await fixture.createAction('serve', "console.log('x')", { port: free });
      const typed = (
        await api('POST', '/api/v1/ports/preflight', { actionId, port: listener.port })
      ).json().data as PortPreflightDto;
      expect(typed).toMatchObject({ port: listener.port, source: 'request', conflict: true });

      const bound = await fixture.createAction('bound', "console.log('x')");
      await api('POST', '/api/v1/ports/bindings', {
        projectId: fixture.projectId,
        actionId: bound,
        port: listener.port,
      });
      const viaBinding = (await api('POST', '/api/v1/ports/preflight', { actionId: bound })).json()
        .data as PortPreflightDto;
      expect(viaBinding).toMatchObject({
        port: listener.port,
        source: 'binding',
        conflict: true,
      });
    });

    it('does not suggest ports that are bound to a project or action', async () => {
      const listener = await spawnTcpListener();
      const actionId = await fixture.createAction('serve', "console.log('x')", {
        port: listener.port,
      });
      const first = (await api('POST', '/api/v1/ports/preflight', { actionId })).json()
        .data as PortPreflightDto;
      const reserved = first.suggestions[0] as number;
      const bound = await api('POST', '/api/v1/ports/bindings', {
        projectId: fixture.projectId,
        port: reserved,
      });
      expect(bound.statusCode).toBe(201);
      const second = (await api('POST', '/api/v1/ports/preflight', { actionId })).json()
        .data as PortPreflightDto;
      expect(second.suggestions).not.toContain(reserved);
    });

    it('answers 404 for an unknown action and 400 for an invalid request', async () => {
      const missing = await api('POST', '/api/v1/ports/preflight', { actionId: 'missing' });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().error.code).toBe('NOT_FOUND');
      for (const body of [{}, { actionId: '' }, { actionId: 'a', port: 0 }]) {
        const response = await api('POST', '/api/v1/ports/preflight', body);
        expect(response.statusCode).toBe(400);
      }
    });

    it('shows an execution of this backend as the managed owner of its port', async () => {
      const port = await pickFreePort();
      const script = `
        require('node:net').createServer().listen(${port}, '127.0.0.1', () => console.log('listening'));
        setInterval(() => {}, 1000);
      `;
      const actionId = await fixture.createAction('serve', script, { port });
      const run = await api('POST', `/api/v1/actions/${actionId}/run`);
      expect(run.statusCode).toBe(202);
      const executionId = run.json().data.id as string;
      await waitFor(async () => !(await check(port)).available);

      const owned = await check(port);
      expect(owned.owner).toMatchObject({
        status: 'managed',
        managed: true,
        executionId,
        actionId,
        projectId: fixture.projectId,
      });
      const preflight = (await api('POST', '/api/v1/ports/preflight', { actionId })).json()
        .data as PortPreflightDto;
      expect(preflight).toMatchObject({ conflict: true });
      expect(preflight.owner).toMatchObject({ managed: true, executionId });
      // Preflight never stops the owner.
      expect((await check(port)).available).toBe(false);

      await api('POST', `/api/v1/executions/${executionId}/cancel`);
      await fixture.waitForTerminal(executionId);
      await waitFor(async () => (await check(port)).available);
    });
  });

  describe('bindings', () => {
    it('creates, lists, filters, updates and deletes bindings', async () => {
      const actionId = await fixture.createAction('serve', LONG_RUNNING_SCRIPT);
      const wide = await api('POST', '/api/v1/ports/bindings', {
        projectId: fixture.projectId,
        port: 4100,
        label: 'web',
      });
      expect(wide.statusCode).toBe(201);
      const wideBinding = wide.json().data as PortBindingDto;
      expect(wideBinding).toMatchObject({
        projectId: fixture.projectId,
        actionId: null,
        port: 4100,
        label: 'web',
      });
      const scoped = (
        await api('POST', '/api/v1/ports/bindings', {
          projectId: fixture.projectId,
          actionId,
          port: 4101,
        })
      ).json().data as PortBindingDto;
      expect(scoped).toMatchObject({ actionId, port: 4101, label: '' });

      // `/ports/bindings` is not read as `/ports/:port`.
      const list = await api('GET', '/api/v1/ports/bindings');
      expect(list.statusCode).toBe(200);
      expect((list.json().data as PortBindingDto[]).map((binding) => binding.port)).toEqual([
        4100, 4101,
      ]);
      const byAction = (await api('GET', `/api/v1/ports/bindings?actionId=${actionId}`)).json()
        .data as PortBindingDto[];
      expect(byAction.map((binding) => binding.id)).toEqual([scoped.id]);
      const byPort = (await api('GET', '/api/v1/ports/bindings?port=4100')).json()
        .data as PortBindingDto[];
      expect(byPort.map((binding) => binding.id)).toEqual([wideBinding.id]);
      expect((await check(4100)).bindings.map((binding) => binding.id)).toEqual([wideBinding.id]);

      const patched = await api('PATCH', `/api/v1/ports/bindings/${wideBinding.id}`, {
        port: 4102,
        label: 'api',
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json().data).toMatchObject({ id: wideBinding.id, port: 4102, label: 'api' });

      const removed = await api('DELETE', `/api/v1/ports/bindings/${wideBinding.id}`);
      expect(removed.statusCode).toBe(204);
      const gone = await api('DELETE', `/api/v1/ports/bindings/${wideBinding.id}`);
      expect(gone.statusCode).toBe(404);
      expect(gone.json().error.code).toBe('NOT_FOUND');
    });

    it('rejects duplicates and port clashes with 409', async () => {
      const body = { projectId: fixture.projectId, port: 4200 };
      expect((await api('POST', '/api/v1/ports/bindings', body)).statusCode).toBe(201);
      const duplicate = await api('POST', '/api/v1/ports/bindings', body);
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error.code).toBe('CONFLICT');
      expect(duplicate.json().error.details.errorCode).toBe('BINDING_CONFLICT');

      const other = (await api('POST', '/api/v1/ports/bindings', { ...body, port: 4201 })).json()
        .data as PortBindingDto;
      const clash = await api('PATCH', `/api/v1/ports/bindings/${other.id}`, { port: 4200 });
      expect(clash.statusCode).toBe(409);
      expect(clash.json().error.code).toBe('CONFLICT');
    });

    it('answers 404 for unknown targets and 400 for invalid input', async () => {
      const noProject = await api('POST', '/api/v1/ports/bindings', {
        projectId: 'missing',
        port: 4300,
      });
      expect(noProject.statusCode).toBe(404);
      const noAction = await api('POST', '/api/v1/ports/bindings', {
        projectId: fixture.projectId,
        actionId: 'missing',
        port: 4300,
      });
      expect(noAction.statusCode).toBe(404);
      const noBinding = await api('PATCH', '/api/v1/ports/bindings/missing', { port: 4300 });
      expect(noBinding.statusCode).toBe(404);

      for (const body of [
        { projectId: fixture.projectId, port: 0 },
        { projectId: fixture.projectId, port: 70_000 },
        { projectId: fixture.projectId },
        { port: 4300 },
      ]) {
        const response = await api('POST', '/api/v1/ports/bindings', body);
        expect(response.statusCode, JSON.stringify(body)).toBe(400);
        expect(response.json().error.code).toBe('VALIDATION_FAILED');
      }
      const empty = await api('PATCH', '/api/v1/ports/bindings/anything', {});
      expect(empty.statusCode).toBe(400);
    });
  });
});
