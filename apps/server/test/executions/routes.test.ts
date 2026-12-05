import type { ExecutionDto } from '@dwp/contracts';
import { mkdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiFixture, LONG_RUNNING_SCRIPT, type ApiFixture } from '../helpers/api-fixture';

interface Entry {
  seq: number;
  at: string;
  stream: 'stdout' | 'stderr';
  text: string;
}

describe('execution API routes', () => {
  let fixture: ApiFixture;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    await fixture.close();
  });

  async function waitFor(condition: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!(await condition())) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for condition.');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  async function runAction(actionId: string) {
    const response = await api('POST', `/api/v1/actions/${actionId}/run`);
    expect(response.statusCode).toBe(202);
    return response.json().data as ExecutionDto;
  }

  async function outputText(executionId: string): Promise<string> {
    const response = await api('GET', `/api/v1/executions/${executionId}/output`);
    return (response.json().data.entries as Entry[]).map((entry) => entry.text).join('');
  }

  describe('running and reading output', () => {
    it('runs a real process and exposes separated stdout/stderr, detail, list and log download', async () => {
      const actionId = await fixture.createAction(
        'talk',
        "console.log('to-stdout'); console.error('to-stderr'); console.log('more-stdout');",
      );
      const queued = await runAction(actionId);
      expect(queued).toMatchObject({
        actionId,
        projectId: fixture.projectId,
        actionName: 'talk',
        state: 'queued',
        rerunOf: null,
        attempt: 1,
        maxAttempts: 1,
        timeoutMs: null,
        command: {
          executable: process.execPath,
          cwd: await realpath(fixture.projectPath),
          useShell: false,
        },
      });
      expect(queued).not.toHaveProperty('output');
      expect(queued).not.toHaveProperty('environment');

      const detail = await fixture.waitForTerminal(queued.id);
      expect(detail).toMatchObject({ state: 'succeeded', exitCode: 0, attempt: 1 });
      expect(detail).not.toHaveProperty('output');
      expect(detail.attempts).toHaveLength(1);
      expect(detail.attempts[0]).toMatchObject({ attempt: 1, state: 'succeeded', exitCode: 0 });
      expect(typeof detail.environment).toBe('object');
      expect(detail.durationMs).toBeGreaterThanOrEqual(0);

      const all = (await api('GET', `/api/v1/executions/${queued.id}/output`)).json().data;
      const entries = all.entries as Entry[];
      expect(entries.map((entry) => entry.seq)).toEqual(
        entries.map((_, index) => (entries[0]?.seq ?? 1) + index),
      );
      expect(
        entries
          .filter((e) => e.stream === 'stdout')
          .map((e) => e.text)
          .join(''),
      ).toBe('to-stdout\nmore-stdout\n');
      expect(
        entries
          .filter((e) => e.stream === 'stderr')
          .map((e) => e.text)
          .join(''),
      ).toBe('to-stderr\n');
      expect(Number.isNaN(Date.parse(entries[0]?.at ?? ''))).toBe(false);
      expect(all).toMatchObject({ truncated: false, lastSeq: entries.at(-1)?.seq });

      const onlyStderr = (
        await api('GET', `/api/v1/executions/${queued.id}/output?stream=stderr`)
      ).json().data;
      expect((onlyStderr.entries as Entry[]).map((e) => e.stream)).toEqual(['stderr']);

      const firstSeq = entries[0]?.seq ?? 1;
      const after = (
        await api('GET', `/api/v1/executions/${queued.id}/output?afterSeq=${firstSeq}&limit=1`)
      ).json().data;
      expect(after.entries).toHaveLength(1);
      expect((after.entries as Entry[])[0]?.seq).toBeGreaterThan(firstSeq);

      const log = await api('GET', `/api/v1/executions/${queued.id}/log`);
      expect(log.statusCode).toBe(200);
      expect(log.headers['content-type']).toContain('text/plain');
      expect(log.headers['content-disposition']).toContain('attachment');
      expect(log.body).toContain('to-stdout');
      expect(log.body).toContain('to-stderr');

      const list = await api('GET', '/api/v1/executions');
      expect(list.statusCode).toBe(200);
      expect(list.json()).toMatchObject({
        data: [{ id: queued.id, state: 'succeeded', exitCode: 0 }],
        nextCursor: null,
      });
    });

    it('filters and paginates the execution list, newest first', async () => {
      const actionId = await fixture.createAction('quick', "console.log('x')");
      const failing = await fixture.createAction('failing', 'process.exit(3)');
      const first = await runAction(actionId);
      await fixture.waitForTerminal(first.id);
      const second = await runAction(failing);
      await fixture.waitForTerminal(second.id);
      const third = await runAction(actionId);
      await fixture.waitForTerminal(third.id);

      const page1 = (await api('GET', '/api/v1/executions?limit=2')).json();
      expect(page1.data.map((e: { id: string }) => e.id)).toEqual([third.id, second.id]);
      expect(page1.nextCursor).toBe('2');
      const page2 = (await api('GET', '/api/v1/executions?limit=2&offset=2')).json();
      expect(page2.data.map((e: { id: string }) => e.id)).toEqual([first.id]);
      expect(page2.nextCursor).toBeNull();

      const failed = (await api('GET', '/api/v1/executions?state=failed')).json().data;
      expect(failed).toHaveLength(1);
      expect(failed[0]).toMatchObject({ id: second.id, exitCode: 3 });
      const byAction = (await api('GET', `/api/v1/executions?actionId=${actionId}`)).json().data;
      expect(byAction).toHaveLength(2);
      const byProject = (
        await api('GET', `/api/v1/executions?projectId=${fixture.projectId}`)
      ).json().data;
      expect(byProject).toHaveLength(3);
      expect((await api('GET', '/api/v1/executions?projectId=nope')).json().data).toEqual([]);

      expect((await api('GET', '/api/v1/executions?state=bogus')).statusCode).toBe(400);
      expect((await api('GET', '/api/v1/executions?limit=0')).statusCode).toBe(400);
    });

    it('records a timeout as timed_out and keeps every retry attempt', async () => {
      const slow = await fixture.createAction('slow', LONG_RUNNING_SCRIPT, { timeoutMs: 400 });
      const timedOut = await fixture.waitForTerminal((await runAction(slow)).id);
      expect(timedOut).toMatchObject({ state: 'timed_out', timeoutMs: 400 });

      const flaky = await fixture.createAction('flaky', "console.error('boom'); process.exit(2)", {
        maxAttempts: 2,
      });
      const detail = await fixture.waitForTerminal((await runAction(flaky)).id);
      expect(detail).toMatchObject({ state: 'failed', exitCode: 2, attempt: 2, maxAttempts: 2 });
      expect(detail.attempts.map((a: { attempt: number }) => a.attempt)).toEqual([1, 2]);
    });
  });

  describe('queue, cancel and rerun', () => {
    it('rejects a duplicate start, lists running work, cancels the whole process and reruns', async () => {
      const actionId = await fixture.createAction('server', LONG_RUNNING_SCRIPT);
      const started = await runAction(actionId);

      const duplicate = await api('POST', `/api/v1/actions/${actionId}/run`);
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error.code).toBe('CONFLICT');
      expect(duplicate.json().error.details.errorCode).toBe('ACTION_ALREADY_ACTIVE');

      await waitFor(async () => (await outputText(started.id)).includes('ready'));
      const queue = (await api('GET', '/api/v1/executions/queue')).json().data;
      expect(queue.queued).toEqual([]);
      expect(queue.running.map((e: { id: string }) => e.id)).toEqual([started.id]);

      const rerunWhileRunning = await api('POST', `/api/v1/executions/${started.id}/rerun`);
      expect(rerunWhileRunning.statusCode).toBe(409);
      expect(rerunWhileRunning.json().error.code).toBe('CONFLICT');
      expect(rerunWhileRunning.json().error.details.errorCode).toBe('RERUN_NOT_ALLOWED');

      const cancelled = await api('POST', `/api/v1/executions/${started.id}/cancel`);
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json().data).toMatchObject({ id: started.id, state: 'cancelled' });
      expect(cancelled.json().data.attempts).toHaveLength(1);
      expect((await api('GET', '/api/v1/executions/queue')).json().data).toEqual({
        queued: [],
        running: [],
      });

      // Cancelling a finished execution is a no-op that still reports its final state.
      const again = await api('POST', `/api/v1/executions/${started.id}/cancel`);
      expect(again.statusCode).toBe(200);
      expect(again.json().data.state).toBe('cancelled');

      const rerun = await api('POST', `/api/v1/executions/${started.id}/rerun`);
      expect(rerun.statusCode).toBe(202);
      expect(rerun.json().data).toMatchObject({
        rerunOf: started.id,
        actionId,
        state: 'queued',
        command: started.command,
      });
      expect(rerun.json().data.id).not.toBe(started.id);
      await waitFor(async () => (await outputText(rerun.json().data.id)).includes('ready'));
      const stopRerun = await api('POST', `/api/v1/executions/${rerun.json().data.id}/cancel`);
      expect(stopRerun.json().data.state).toBe('cancelled');
    });

    it('queues work beyond the concurrency limit and cancels a queued execution', async () => {
      const ids: string[] = [];
      for (let index = 0; index < 5; index += 1) {
        const actionId = await fixture.createAction(`long-${index}`, LONG_RUNNING_SCRIPT);
        ids.push((await runAction(actionId)).id);
      }

      await waitFor(async () => {
        const queue = (await api('GET', '/api/v1/executions/queue')).json().data;
        return queue.running.length === 4 && queue.queued.length === 1;
      });
      const queue = (await api('GET', '/api/v1/executions/queue')).json().data;
      const queuedId = queue.queued[0].id as string;
      expect(queuedId).toBe(ids[4]);
      expect(queue.queued[0].state).toBe('queued');

      const cancelled = await api('POST', `/api/v1/executions/${queuedId}/cancel`);
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json().data).toMatchObject({ state: 'cancelled', attempts: [] });
      const after = (await api('GET', '/api/v1/executions/queue')).json().data;
      expect(after.queued).toEqual([]);
      expect(after.running).toHaveLength(4);
      // Remaining processes are stopped by server.close() in afterEach.
    });

    it('returns 404 for unknown actions and executions', async () => {
      expect((await api('POST', '/api/v1/actions/missing/run')).statusCode).toBe(404);
      for (const [method, suffix] of [
        ['GET', ''],
        ['GET', '/output'],
        ['GET', '/log'],
        ['POST', '/cancel'],
        ['POST', '/rerun'],
      ] as const) {
        const response = await api(method, `/api/v1/executions/missing${suffix}`);
        expect(response.statusCode, `${method} ${suffix}`).toBe(404);
        expect(response.json().error.code).toBe('NOT_FOUND');
      }
    });

    it('keeps history after the action is deleted, and can still rerun it as a record', async () => {
      const actionId = await fixture.createAction('ephemeral', "console.log('once')");
      const started = await runAction(actionId);
      await fixture.waitForTerminal(started.id);

      expect((await api('DELETE', `/api/v1/actions/${actionId}`)).statusCode).toBe(204);
      const detail = await api('GET', `/api/v1/executions/${started.id}`);
      expect(detail.statusCode).toBe(200);
      expect(detail.json().data).toMatchObject({ state: 'succeeded', actionName: 'ephemeral' });
      expect(await outputText(started.id)).toBe('once\n');
      expect((await api('POST', `/api/v1/actions/${actionId}/run`)).statusCode).toBe(404);
    });
  });

  describe('action CRUD', () => {
    it('creates with defaults, lists, patches and deletes an action', async () => {
      const created = await api('POST', `/api/v1/projects/${fixture.projectId}/actions`, {
        category: 'build',
        name: 'Compile',
        executable: 'tsc',
        args: ['-b'],
      });
      expect(created.statusCode).toBe(201);
      const action = created.json().data;
      expect(action).toMatchObject({
        projectId: fixture.projectId,
        category: 'build',
        name: 'Compile',
        executable: 'tsc',
        args: ['-b'],
        useShell: false,
        timeoutMs: null,
        maxAttempts: 1,
        workingDirectory: await realpath(fixture.projectPath),
      });

      const list = await api('GET', `/api/v1/projects/${fixture.projectId}/actions`);
      expect(list.json().data).toEqual([action]);

      const patched = await api('PATCH', `/api/v1/actions/${action.id}`, {
        name: 'Compile all',
        timeoutMs: 60_000,
        maxAttempts: 3,
        useShell: true,
        workingDirectory: 'sub',
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json().data).toMatchObject({
        id: action.id,
        name: 'Compile all',
        timeoutMs: 60_000,
        maxAttempts: 3,
        useShell: true,
        workingDirectory: join(await realpath(fixture.projectPath), 'sub'),
        executable: 'tsc',
      });
      const cleared = await api('PATCH', `/api/v1/actions/${action.id}`, { timeoutMs: null });
      expect(cleared.json().data.timeoutMs).toBeNull();

      expect((await api('DELETE', `/api/v1/actions/${action.id}`)).statusCode).toBe(204);
      expect((await api('DELETE', `/api/v1/actions/${action.id}`)).statusCode).toBe(404);
      expect((await api('PATCH', `/api/v1/actions/${action.id}`, { name: 'x' })).statusCode).toBe(
        404,
      );
    });

    it('runs an action in its configured working directory', async () => {
      await mkdir(join(fixture.projectPath, 'sub', 'deeper'), { recursive: true });
      const actionId = await fixture.createAction('cwd', 'console.log(process.cwd())', {
        workingDirectory: 'sub/deeper',
      });
      const detail = await fixture.waitForTerminal((await runAction(actionId)).id);
      expect(await outputText(detail.id)).toBe(
        `${join(await realpath(fixture.projectPath), 'sub', 'deeper')}\n`,
      );
    });

    it('rejects working directories outside the project, including via symlink', async () => {
      const base = { category: 'run', name: 'escape', executable: 'node' };
      for (const workingDirectory of [
        '../outside',
        fixture.outsidePath,
        'linked-outside',
        'does-not-exist',
      ]) {
        const created = await api('POST', `/api/v1/projects/${fixture.projectId}/actions`, {
          ...base,
          workingDirectory,
        });
        expect(created.statusCode, workingDirectory).toBe(403);
        expect(created.json().error.code).toBe('PATH_NOT_ALLOWED');
      }
      expect(
        (await api('GET', `/api/v1/projects/${fixture.projectId}/actions`)).json().data,
      ).toEqual([]);

      const actionId = await fixture.createAction('ok', "console.log('ok')");
      for (const workingDirectory of ['..', 'linked-outside']) {
        const patched = await api('PATCH', `/api/v1/actions/${actionId}`, { workingDirectory });
        expect(patched.statusCode, workingDirectory).toBe(403);
        expect(patched.json().error.code).toBe('PATH_NOT_ALLOWED');
      }
    });

    it('validates input and references', async () => {
      const url = `/api/v1/projects/${fixture.projectId}/actions`;
      const invalid = await api('POST', url, { category: 'run', name: '', executable: 'x' });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe('VALIDATION_FAILED');
      expect(
        (await api('POST', url, { category: 'run', name: 'n', executable: 'x', maxAttempts: 99 }))
          .statusCode,
      ).toBe(400);
      expect(
        (
          await api('POST', url, {
            category: 'run',
            name: 'n',
            executable: 'x',
            moduleId: 'nope',
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await api('POST', '/api/v1/projects/missing/actions', {
            category: 'run',
            name: 'n',
            executable: 'x',
          })
        ).statusCode,
      ).toBe(404);
      const actionId = await fixture.createAction('a', "console.log('a')");
      expect((await api('PATCH', `/api/v1/actions/${actionId}`, {})).statusCode).toBe(400);
      expect((await api('PATCH', '/api/v1/actions/missing', { name: 'x' })).statusCode).toBe(404);
    });
  });

  describe('environment handling', () => {
    it('does not leak host secrets into the child process or the stored snapshot', async () => {
      const previous = process.env.DWP_TEST_SECRET_TOKEN;
      process.env.DWP_TEST_SECRET_TOKEN = 'host-secret-value-123';
      try {
        const actionId = await fixture.createAction(
          'env',
          "console.log(process.env.DWP_TEST_SECRET_TOKEN ? 'leaked' : 'absent');",
        );
        const detail = await fixture.waitForTerminal((await runAction(actionId)).id);
        expect(await outputText(detail.id)).toBe('absent\n');
        expect(JSON.stringify(detail)).not.toContain('host-secret-value-123');
        expect(detail.environment).not.toHaveProperty('DWP_TEST_SECRET_TOKEN');
      } finally {
        if (previous === undefined) delete process.env.DWP_TEST_SECRET_TOKEN;
        else process.env.DWP_TEST_SECRET_TOKEN = previous;
      }
    });

    it('masks secret-looking keys in the detail even if one was stored unmasked', async () => {
      const actionId = await fixture.createAction('noop', 'process.exit(0)');
      const record = fixture.server.projectsRuntime.executionRepository.createExecution({
        projectId: fixture.projectId,
        actionId,
        actionName: 'noop',
        state: 'succeeded',
        command: { executable: 'node', args: [], cwd: fixture.projectPath, useShell: false },
        environment: { PATH: '/usr/bin', GITHUB_TOKEN: 'ghp_raw', db_password: 'hunter2' },
      });
      const detail = (await api('GET', `/api/v1/executions/${record.id}`)).json().data;
      expect(detail.environment).toEqual({
        PATH: '/usr/bin',
        GITHUB_TOKEN: '***',
        db_password: '***',
      });
      expect(JSON.stringify(detail)).not.toMatch(/ghp_raw|hunter2/);
      const list = await api('GET', '/api/v1/executions');
      expect(list.body).not.toMatch(/ghp_raw|hunter2/);
    });
  });

  describe('security', () => {
    it('keeps execution routes behind the local session and host checks', async () => {
      const noCookie = await fixture.server.inject({
        method: 'GET',
        url: '/api/v1/executions',
        headers: { host: '127.0.0.1:7800', origin: 'http://127.0.0.1:5180' },
      });
      expect(noCookie.statusCode).toBe(401);
      const badHost = await fixture.server.inject({
        method: 'GET',
        url: '/api/v1/executions/queue',
        headers: { host: 'portal.example:7800', origin: 'http://127.0.0.1:5180' },
      });
      expect(badHost.statusCode).toBe(403);
    });
  });
});
