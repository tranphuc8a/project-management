import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DuplicateStartError, ExecutionScheduler } from '@dwp/core';
import { NodeProcessDriver } from '@dwp/host';
import {
  ExecutionsRepository,
  openDatabase,
  ProjectsRepository,
  type ExecutionRecord,
} from '@dwp/storage';
import { ExecutionRunner } from '../../src/executions/execution-runner';
import { LogStore } from '../../src/executions/log-store';
import { ExecutionService, type ExecutionEvent } from '../../src/executions/service';

async function waitFor<T>(read: () => T | undefined | false, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('ExecutionService', () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let executions: ExecutionsRepository;
  let service: ExecutionService;
  let events: ExecutionEvent[];
  let projectId: string;

  function build(maxConcurrent = 4) {
    return new ExecutionService({
      projects,
      executions,
      runner: new ExecutionRunner(new NodeProcessDriver(), {
        gracePeriodMs: 100,
        batchIntervalMs: 10,
      }),
      logStore: new LogStore(join(directory, 'logs')),
      scheduler: new ExecutionScheduler({ maxConcurrent }),
      environment: () => ({ PATH: process.env.PATH ?? '', DEPLOY_TOKEN: 's3cr3t-value' }),
      publish: (event) => events.push(event),
    });
  }

  function action(
    name: string,
    script: string,
    extra: { timeoutMs?: number; maxAttempts?: number } = {},
  ) {
    return projects.createAction({
      projectId,
      category: 'run',
      name,
      executable: process.execPath,
      args: ['-e', script],
      workingDirectory: directory,
      ...extra,
    });
  }

  const stateOf = (id: string) => service.get(id)?.state;
  const finished = (id: string) => {
    const record = service.get(id);
    return record && ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(record.state)
      ? record
      : undefined;
  };

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-exec-service-'));
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    executions = new ExecutionsRepository(database);
    events = [];
    projectId = projects.createProject({ name: 'Demo', path: directory }).id;
    service = build();
  });

  afterEach(async () => {
    await service.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('runs an action, keeps stdout and stderr separate, and records history and events', async () => {
    const run = action('Both', "console.log('to-out'); console.error('to-err'); process.exit(0)");
    const queued = service.startAction(run.id);
    expect(queued.state).toBe('queued');
    expect(queued.environment.DEPLOY_TOKEN).toBe('***');
    expect(queued.environment.PATH).toBeTruthy();

    const done = await waitFor(() => finished(queued.id));
    expect(done).toMatchObject({ state: 'succeeded', exitCode: 0, attempt: 1 });
    expect(done.durationMs).toBeGreaterThanOrEqual(0);
    expect(service.attempts(done.id)).toHaveLength(1);

    const output = await service.readOutput(done.id);
    expect(output.entries.filter((e) => e.stream === 'stdout').map((e) => e.text.trim())).toEqual([
      'to-out',
    ]);
    expect(output.entries.filter((e) => e.stream === 'stderr').map((e) => e.text.trim())).toEqual([
      'to-err',
    ]);

    const states = events.flatMap((e) => (e.type === 'state' ? [e.execution.state] : []));
    expect(states).toEqual(['queued', 'starting', 'running', 'succeeded']);
    expect(events.some((e) => e.type === 'output')).toBe(true);
  });

  it('rejects a duplicate start of the same action while it is queued or running', async () => {
    const run = action('Long', 'setInterval(() => {}, 1000)');
    const first = service.startAction(run.id);
    expect(() => service.startAction(run.id)).toThrow(DuplicateStartError);
    expect(service.list({ actionId: run.id })).toHaveLength(1);
    await service.cancel(first.id);
    expect(stateOf(first.id)).toBe('cancelled');
    expect(service.startAction(run.id).id).not.toBe(first.id);
  });

  it('queues beyond the concurrency limit and starts waiting work in order', async () => {
    await service.close();
    service = build(1);
    const slow = action('Slow', 'setTimeout(() => {}, 400)');
    const next = action('Next', "console.log('next')");
    const first = service.startAction(slow.id);
    const second = service.startAction(next.id);
    expect(second.state).toBe('queued');
    expect(service.queue().queued.map((e) => e.id)).toEqual([second.id]);
    expect(service.queue().running.map((e) => e.id)).toEqual([first.id]);

    await waitFor(() => finished(second.id));
    expect(finished(first.id)?.endedAt).toBeLessThanOrEqual(service.get(second.id)?.startedAt ?? 0);
    expect(stateOf(second.id)).toBe('succeeded');
  });

  it('runs sequential jobs of one group one at a time in enqueue order', async () => {
    const one = action('One', 'setTimeout(() => {}, 250)');
    const two = action('Two', "console.log('two')");
    const a = service.startAction(one.id, { mode: 'sequential', groupKey: 'g' });
    const b = service.startAction(two.id, { mode: 'sequential', groupKey: 'g' });
    expect(b.state).toBe('queued');
    await waitFor(() => finished(b.id));
    expect(finished(a.id)?.endedAt).toBeLessThanOrEqual(service.get(b.id)?.startedAt ?? 0);
  });

  it('cancels a queued execution without ever starting it', async () => {
    await service.close();
    service = build(1);
    const slow = action('Slow', 'setInterval(() => {}, 1000)');
    const waiting = action('Waiting', "console.log('never')");
    const running = service.startAction(slow.id);
    const queued = service.startAction(waiting.id);
    const cancelled = await service.cancel(queued.id);
    expect(cancelled).toMatchObject({ state: 'cancelled', startedAt: null });
    expect((await service.readOutput(queued.id)).entries).toEqual([]);
    await service.cancel(running.id);
  });

  it('cancels a running execution and its child process tree', async () => {
    const pidFile = join(directory, 'child.pid');
    const script = `
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
      setInterval(() => {}, 1000);`;
    const run = action('Tree', script);
    const started = service.startAction(run.id);
    const pid = await (async () => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        try {
          return Number(await readFile(pidFile, 'utf8'));
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }
      throw new Error('child pid file was never written');
    })();
    const cancelled = await service.cancel(started.id);
    expect(cancelled.state).toBe('cancelled');
    await waitFor(() => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    });
  });

  it('reports timed_out when the action timeout elapses', async () => {
    const run = action('Hang', 'setInterval(() => {}, 1000)', { timeoutMs: 300 });
    const started = service.startAction(run.id);
    const done = await waitFor(() => finished(started.id));
    expect(done.state).toBe('timed_out');
    expect(done.timeoutMs).toBe(300);
  });

  it('retries failed attempts, keeping every attempt in history', async () => {
    const counter = join(directory, 'counter');
    await writeFile(counter, '0');
    const script = `
      const fs = require('node:fs');
      const n = Number(fs.readFileSync(${JSON.stringify(counter)}, 'utf8')) + 1;
      fs.writeFileSync(${JSON.stringify(counter)}, String(n));
      process.exit(n < 3 ? 1 : 0);`;
    const run = action('Flaky', script, { maxAttempts: 3 });
    const started = service.startAction(run.id);
    const done = await waitFor(() => finished(started.id));
    expect(done).toMatchObject({ state: 'succeeded', attempt: 3, maxAttempts: 3 });
    expect(service.attempts(done.id).map((a) => [a.attempt, a.state])).toEqual([
      [1, 'failed'],
      [2, 'failed'],
      [3, 'succeeded'],
    ]);
  });

  it('does not retry a cancelled execution', async () => {
    const run = action('Cancelled', 'setInterval(() => {}, 1000)', { maxAttempts: 3 });
    const started = service.startAction(run.id);
    await waitFor(() => stateOf(started.id) === 'running');
    const cancelled = await service.cancel(started.id);
    expect(cancelled.state).toBe('cancelled');
    expect(service.attempts(started.id)).toHaveLength(1);
  });

  it('reruns a finished execution as a new record and leaves the original untouched', async () => {
    const run = action('Once', "console.log('hello')");
    const originalId = service.startAction(run.id).id;
    const original = await waitFor(() => finished(originalId));
    const rerun = service.rerun(original.id);
    expect(rerun).toMatchObject({ rerunOf: original.id, attempt: 1, actionId: run.id });
    expect(rerun.id).not.toBe(original.id);
    expect(rerun.command).toEqual(original.command);
    const done = await waitFor(() => finished(rerun.id));
    expect(done.state).toBe('succeeded');
    expect(service.get(original.id)).toEqual(original);
    expect(() => service.rerun('missing')).toThrow(/not found/);

    const hang = action('Hang2', 'setInterval(() => {}, 1000)');
    const live = service.startAction(hang.id);
    expect(() => service.rerun(live.id)).toThrow();
    await service.cancel(live.id);
  });

  it('records a failed execution with a stderr message when the process cannot start', async () => {
    const broken = projects.createAction({
      projectId,
      category: 'run',
      name: 'Missing',
      executable: join(directory, 'no-such-binary'),
      workingDirectory: directory,
    });
    const started = service.startAction(broken.id);
    const done = await waitFor(() => finished(started.id));
    expect(done.state).toBe('failed');
    expect((await service.readOutput(done.id)).entries.some((e) => e.stream === 'stderr')).toBe(
      true,
    );
    // A later start of the same action is allowed again (no stuck scheduler slot).
    expect(() => service.startAction(broken.id)).not.toThrow();
  });

  it('closes executions left running by a previous backend on startup', () => {
    const stale: ExecutionRecord = executions.createExecution({
      projectId,
      actionId: 'a',
      actionName: 'Old',
      command: { executable: 'x', args: [], cwd: directory, useShell: false },
      state: 'running',
    });
    expect(service.recoverOnStartup()).toBe(1);
    expect(service.get(stale.id)).toMatchObject({ state: 'failed', signal: 'INTERRUPTED' });
  });

  it('keeps history after the project record is deleted', async () => {
    const run = action('Once', "console.log('x')");
    const startedId = service.startAction(run.id).id;
    const done = await waitFor(() => finished(startedId));
    projects.deleteProject(projectId);
    expect(service.get(done.id)).not.toBeNull();
    expect((await service.readOutput(done.id)).entries.length).toBeGreaterThan(0);
  });
});
