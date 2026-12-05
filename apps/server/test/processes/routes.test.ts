import type { ProcessDetailDto, ProcessDto, ProcessListDto } from '@dwp/contracts';
import { ManagedProcessesRepository } from '@dwp/storage';
import { spawn } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiFixture, LONG_RUNNING_SCRIPT, type ApiFixture } from '../helpers/api-fixture';
import { killTcpListeners, spawnTcpListener } from '../helpers/tcp-listener';

async function waitFor(condition: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition.');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('process API routes', () => {
  let fixture: ApiFixture;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    await killTcpListeners();
    await fixture.close();
  });

  async function detail(pid: number): Promise<ProcessDetailDto> {
    const response = await api('GET', `/api/v1/processes/${pid}`);
    expect(response.statusCode).toBe(200);
    return response.json().data as ProcessDetailDto;
  }

  async function startExecution(script = LONG_RUNNING_SCRIPT) {
    const actionId = await fixture.createAction('long', script);
    const response = await api('POST', `/api/v1/actions/${actionId}/run`);
    expect(response.statusCode).toBe(202);
    const executionId = response.json().data.id as string;
    let managed: ProcessDto | undefined;
    await waitFor(async () => {
      const list = (await api('GET', '/api/v1/processes?scope=portal')).json()
        .data as ProcessListDto;
      managed = list.processes.find((entry) => entry.executionId === executionId);
      return managed !== undefined;
    });
    return { actionId, executionId, managed: managed as ProcessDto };
  }

  describe('listing', () => {
    it('requires the local session', async () => {
      const response = await fixture.server.inject({ method: 'GET', url: '/api/v1/processes' });
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.statusCode).toBeLessThan(500);
    });

    it('lists only portal processes in the default scope and every process with scope=all', async () => {
      const stranger = await spawnTcpListener();
      const portal = (await api('GET', '/api/v1/processes')).json().data as ProcessListDto;
      expect(portal.processes.every((entry) => entry.status !== 'unmanaged')).toBe(true);
      expect(portal.processes.some((entry) => entry.pid === stranger.pid)).toBe(false);

      const all = (await api('GET', `/api/v1/processes?scope=all&query=${stranger.pid}`)).json()
        .data as ProcessListDto;
      expect(all.processes).toHaveLength(1);
      expect(all.processes[0]).toMatchObject({
        pid: stranger.pid,
        status: 'unmanaged',
        managed: false,
        protected: false,
        executionId: null,
      });
      expect(all.processes[0]?.startTicks).toEqual(expect.any(Number));
    });

    it('marks the backend itself and its ancestors as protected', async () => {
      const own = await detail(process.pid);
      expect(own).toMatchObject({ pid: process.pid, protected: true, status: 'unmanaged' });
      expect(own.requiresAcknowledgement).toBe(true);
    });

    it('limits the list and reports truncation, and validates the query', async () => {
      const limited = (await api('GET', '/api/v1/processes?scope=all&limit=1')).json()
        .data as ProcessListDto;
      expect(limited.processes).toHaveLength(1);
      expect(limited.truncated).toBe(true);

      for (const url of [
        '/api/v1/processes?scope=nope',
        '/api/v1/processes?limit=0',
        '/api/v1/processes?limit=5000',
      ]) {
        const response = await api('GET', url);
        expect(response.statusCode).toBe(400);
        expect(response.json().error.code).toBe('VALIDATION_FAILED');
      }
    });

    it('answers 404 for an unknown pid and 400 for a malformed one', async () => {
      const missing = await api('GET', '/api/v1/processes/4194000');
      expect(missing.statusCode).toBe(404);
      expect(missing.json().error.code).toBe('NOT_FOUND');
      expect(missing.json().error.details.errorCode).toBe('PROCESS_NOT_FOUND');
      const malformed = await api('GET', '/api/v1/processes/abc');
      expect(malformed.statusCode).toBe(400);
    });
  });

  describe('stopping processes the portal does not manage', () => {
    it('refuses with 412 and keeps the process alive when acknowledged is missing or false', async () => {
      const stranger = await spawnTcpListener();
      const before = await detail(stranger.pid);
      expect(before.requiresAcknowledgement).toBe(true);

      for (const body of [undefined, {}, { acknowledged: false }]) {
        const response = await api('POST', `/api/v1/processes/${stranger.pid}/stop`, body);
        expect(response.statusCode).toBe(412);
        const { error } = response.json();
        expect(error.code).toBe('CONFIRMATION_REQUIRED');
        expect(error.message).toMatch(/not started by the portal/);
        expect(error.message).toMatch(/unsaved work is lost/);
        expect(error.details).toMatchObject({ pid: stranger.pid, requiresAcknowledgement: true });
      }
      expect(stranger.alive()).toBe(true);
      expect(isAlive(stranger.pid)).toBe(true);
    });

    it('stops it with acknowledged and the identity that was shown', async () => {
      const stranger = await spawnTcpListener();
      const shown = await detail(stranger.pid);
      const response = await api('POST', `/api/v1/processes/${stranger.pid}/stop`, {
        acknowledged: true,
        expectedStartTicks: shown.startTicks,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toMatchObject({
        pid: stranger.pid,
        status: 'unmanaged',
        outcome: 'stopped',
        method: 'terminate',
        executionId: null,
        survivors: [],
      });
      await waitFor(async () => !stranger.alive());

      const after = await api('GET', `/api/v1/processes/${stranger.pid}`);
      expect(after.statusCode).toBe(404);
    });

    it('answers 409 and leaves the process alone when the start identity differs', async () => {
      const stranger = await spawnTcpListener();
      const shown = await detail(stranger.pid);
      const response = await api('POST', `/api/v1/processes/${stranger.pid}/stop`, {
        acknowledged: true,
        expectedStartTicks: (shown.startTicks ?? 0) + 1,
      });
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('CONFLICT');
      expect(stranger.alive()).toBe(true);
    });

    it('answers 404 for a pid that does not exist and 400 for an invalid body', async () => {
      const missing = await api('POST', '/api/v1/processes/4194000/stop', { acknowledged: true });
      expect(missing.statusCode).toBe(404);
      const invalid = await api('POST', '/api/v1/processes/4194000/stop', {
        acknowledged: 'yes',
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('protected processes', () => {
    it('never signals the backend, its ancestors, init or kernel threads, even when acknowledged', async () => {
      const ancestors = new Set<number>([process.pid, process.ppid, 1, 2]);
      for (const pid of ancestors) {
        const response = await api('POST', `/api/v1/processes/${pid}/stop`, {
          acknowledged: true,
        });
        expect(response.statusCode, `pid ${pid}`).toBe(403);
        expect(response.json().error.code).toBe('FORBIDDEN');
      }
      expect(isAlive(process.pid)).toBe(true);
      expect(isAlive(process.ppid)).toBe(true);
    });
  });

  describe('executions of this backend', () => {
    it('shows a running execution as managed with its children, and stops it through cancel', async () => {
      const { executionId, managed } = await startExecution();
      expect(managed).toMatchObject({
        status: 'managed',
        managed: true,
        projectId: fixture.projectId,
        rootPid: null,
        depth: 0,
        protected: false,
      });
      const shown = await detail(managed.pid);
      expect(shown.requiresAcknowledgement).toBe(false);
      expect(shown.tree[0]?.pid).toBe(managed.pid);

      // A managed process needs no acknowledgement.
      const response = await api('POST', `/api/v1/processes/${managed.pid}/stop`, {
        expectedStartTicks: managed.startTicks,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toMatchObject({
        pid: managed.pid,
        status: 'managed',
        outcome: 'stopped',
        method: 'execution_cancel',
        executionId,
      });
      const finished = await fixture.waitForTerminal(executionId);
      expect(finished.state).toBe('cancelled');
      await waitFor(async () => !isAlive(managed.pid));

      const list = (await api('GET', '/api/v1/processes?scope=portal')).json()
        .data as ProcessListDto;
      expect(list.processes.some((entry) => entry.pid === managed.pid)).toBe(false);
    });

    it('lists the children of a managed process as managed descendants', async () => {
      const script = `
        const { spawn } = require('node:child_process');
        const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
        console.log('child=' + child.pid);
        setInterval(() => {}, 1000);
      `;
      const { executionId, managed } = await startExecution(script);
      let children: ProcessDto[] = [];
      await waitFor(async () => {
        children = (await detail(managed.pid)).tree.filter((entry) => entry.pid !== managed.pid);
        return children.length > 0;
      });
      expect(children[0]).toMatchObject({
        status: 'managed',
        rootPid: managed.pid,
        depth: 1,
        executionId,
      });
      const cancelled = await api('POST', `/api/v1/executions/${executionId}/cancel`);
      expect(cancelled.statusCode).toBe(200);
      await waitFor(async () => !isAlive(children[0]?.pid ?? 0));
    });
  });

  describe('after a backend restart', () => {
    it('reports an execution process left by the previous backend as an orphan that can be stopped', async () => {
      const { executionId, managed } = await startExecution();
      // The first backend is still alive, but a second one on the same database cannot tell.
      const second = await fixture.reopen();
      const list = (await second.api('GET', '/api/v1/processes?scope=portal')).json()
        .data as ProcessListDto;
      const orphan = list.processes.find((entry) => entry.pid === managed.pid);
      expect(orphan).toMatchObject({ status: 'orphan', managed: true, executionId });

      const response = await second.api('POST', `/api/v1/processes/${managed.pid}/stop`, {
        expectedStartTicks: orphan?.startTicks,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toMatchObject({ status: 'orphan', method: 'terminate' });
      await waitFor(async () => !isAlive(managed.pid));
      await fixture.waitForTerminal(executionId);
    });

    it('reports a recorded process that no longer exists as lost', async () => {
      const actionId = await fixture.createAction('quick', "console.log('done');");
      const run = await api('POST', `/api/v1/actions/${actionId}/run`);
      const executionId = run.json().data.id as string;
      await fixture.waitForTerminal(executionId);

      const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
      const gonePid = gone.pid ?? 0;
      await new Promise((resolve) => gone.once('exit', resolve));
      new ManagedProcessesRepository(fixture.server.projectsRuntime.database).register({
        id: 'stale-identity',
        executionId,
        projectId: fixture.projectId,
        actionId,
        pid: gonePid,
        startTicks: 1,
        startedAt: Date.now() - 60_000,
        commandHash: 'hash',
        command: { executable: 'node', args: ['stale'], cwd: fixture.projectPath },
      });

      const second = await fixture.reopen();
      const list = (await second.api('GET', '/api/v1/processes?scope=portal')).json()
        .data as ProcessListDto;
      const lost = list.processes.find((entry) => entry.pid === gonePid);
      expect(lost).toMatchObject({
        status: 'lost',
        managed: false,
        executionId,
        ppid: null,
        protected: false,
      });
      expect(lost?.lostReason).toEqual(expect.any(String));

      // A lost process has nothing to stop.
      const stop = await second.api('POST', `/api/v1/processes/${gonePid}/stop`, {
        acknowledged: true,
      });
      expect(stop.statusCode).toBe(404);
    });
  });
});
