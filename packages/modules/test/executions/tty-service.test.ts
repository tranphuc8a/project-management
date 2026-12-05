import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExecutionScheduler } from '@dwp/core';
import {
  CompositeProcessDriver,
  createPlatformTerminals,
  NodeProcessDriver,
  PtyProcessDriver,
} from '@dwp/host';
import { ExecutionsRepository, openDatabase, ProjectsRepository } from '@dwp/storage';
import { ExecutionRunner } from '../../src/executions/execution-runner';
import { LogStore } from '../../src/executions/log-store';
import {
  ExecutionNotFoundError,
  ExecutionService,
  TtyUnavailableError,
} from '../../src/executions/service';

const describeLinux = process.platform === 'linux' ? describe : describe.skip;

async function waitFor<T>(
  read: () => T | undefined | false,
  what: string,
  ms = 10_000,
): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describeLinux('ExecutionService: tty executions (real pseudo-terminals)', () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let executions: ExecutionsRepository;
  let service: ExecutionService;
  let projectId: string;

  function build(ttyEnabled = true) {
    return new ExecutionService({
      projects,
      executions,
      runner: new ExecutionRunner(
        new CompositeProcessDriver(
          new NodeProcessDriver(),
          new PtyProcessDriver({ terminals: createPlatformTerminals().driver }),
        ),
        { gracePeriodMs: 100, batchIntervalMs: 10 },
      ),
      logStore: new LogStore(join(directory, 'logs')),
      scheduler: new ExecutionScheduler({ maxConcurrent: 4 }),
      environment: () => ({ PATH: process.env['PATH'] ?? '', HOME: directory }),
      ttyEnabled,
    });
  }

  function shellAction(name: string, script: string, maxAttempts?: number) {
    return projects.createAction({
      projectId,
      category: 'run',
      name,
      executable: 'sh',
      args: ['-c', script],
      workingDirectory: directory,
      ...(maxAttempts === undefined ? {} : { maxAttempts }),
    });
  }

  const running = (id: string) => (service.get(id)?.state === 'running' ? true : undefined);
  const finished = (id: string) => {
    const record = service.get(id);
    return record && ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(record.state)
      ? record
      : undefined;
  };
  const textOf = async (id: string) =>
    (await service.readOutput(id)).entries.map((entry) => entry.text).join('');

  /** The program reads only after printing its prompt, so wait for it before typing. */
  async function outputIncludes(id: string, text: string): Promise<void> {
    for (let i = 0; i < 400; i += 1) {
      if ((await textOf(id)).includes(text)) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out waiting for output: ${text}`);
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-exec-tty-'));
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    executions = new ExecutionsRepository(database);
    projectId = projects.createProject({ name: 'Demo', path: directory }).id;
    service = build();
  });

  afterEach(async () => {
    await service.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('runs in a TTY, accepts input and resize, and logs only the terminal output as stdout', async () => {
    const run = shellAction(
      'Ask',
      'test -t 1 && echo is-tty; printf "name? "; read name; echo "got:$name size:$(stty size)"',
    );
    const started = service.startAction(run.id, { tty: true });
    expect(started.tty).toBe(true);
    await waitFor(() => running(started.id), 'running');
    await outputIncludes(started.id, 'name? ');
    service.resizeTerminal(started.id, 77, 22);
    service.sendInput(started.id, 'Ada\r');

    const done = await waitFor(() => finished(started.id), 'finished');
    expect(done.state).toBe('succeeded');
    const output = await service.readOutput(started.id);
    expect(new Set(output.entries.map((entry) => entry.stream))).toEqual(new Set(['stdout']));
    const text = output.entries.map((entry) => entry.text).join('');
    expect(text).toContain('is-tty');
    expect(text).toContain('got:Ada size:22 77');
    const seqs = output.entries.map((entry) => entry.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it('does not store what was typed: a silent prompt leaves no trace of the secret in the log', async () => {
    const run = shellAction(
      'Secret',
      'stty -echo; printf "pw? "; read pw; stty echo; echo "length:${#pw}"',
    );
    const started = service.startAction(run.id, { tty: true });
    await waitFor(() => running(started.id), 'running');
    await outputIncludes(started.id, 'pw? ');
    service.sendInput(started.id, 'hunter2-secret\r');
    await waitFor(() => finished(started.id), 'finished');
    const text = await textOf(started.id);
    expect(text).toContain('length:14');
    expect(text).not.toContain('hunter2');
  });

  it('keeps tty on a rerun and on retried attempts', async () => {
    const run = shellAction('Flaky', 'test -t 1 && echo tty-attempt; exit 3', 2);
    const first = service.startAction(run.id, { tty: true });
    const done = await waitFor(() => finished(first.id), 'finished after retry');
    expect(done).toMatchObject({ state: 'failed', attempt: 2, tty: true });
    expect((await textOf(first.id)).match(/tty-attempt/g)).toHaveLength(2);

    const again = service.rerun(first.id);
    expect(again.tty).toBe(true);
    await waitFor(() => finished(again.id), 'rerun finished');
    expect(service.get(again.id)?.tty).toBe(true);
    expect(await textOf(again.id)).toContain('tty-attempt');
  });

  it('refuses input unless the execution is a running tty execution', async () => {
    const pipe = shellAction('Pipe', 'sleep 30');
    const pipeRun = service.startAction(pipe.id);
    await waitFor(() => running(pipeRun.id), 'pipe running');
    expect(() => service.sendInput(pipeRun.id, 'x')).toThrowError(
      expect.objectContaining({ name: 'ExecutionInputError', code: 'NOT_INTERACTIVE' }),
    );
    expect(() => service.resizeTerminal(pipeRun.id, 80, 24)).toThrowError(
      expect.objectContaining({ code: 'NOT_INTERACTIVE' }),
    );
    await service.cancel(pipeRun.id);

    const terminal = shellAction('Term', 'sleep 30');
    const run = service.startAction(terminal.id, { tty: true });
    await waitFor(() => running(run.id), 'tty running');
    expect(() => service.sendInput(run.id, 'x'.repeat(64 * 1024 + 1))).toThrowError(
      expect.objectContaining({ code: 'INVALID_INPUT' }),
    );
    expect(() => service.resizeTerminal(run.id, 0, 24)).toThrowError(
      expect.objectContaining({ code: 'INVALID_INPUT' }),
    );
    await service.cancel(run.id);
    expect(service.get(run.id)?.state).toBe('cancelled');
    expect(() => service.sendInput(run.id, 'x')).toThrowError(
      expect.objectContaining({ code: 'NOT_RUNNING' }),
    );
    expect(() => service.sendInput('missing', 'x')).toThrow(ExecutionNotFoundError);
  });

  it('a queued tty execution is NOT_RUNNING', async () => {
    await service.close();
    service = new ExecutionService({
      projects,
      executions,
      runner: new ExecutionRunner(new NodeProcessDriver()),
      logStore: new LogStore(join(directory, 'logs2')),
      scheduler: new ExecutionScheduler({ maxConcurrent: 1 }),
      environment: () => ({ PATH: process.env['PATH'] ?? '' }),
      ttyEnabled: false,
    });
    const record = executions.createExecution({
      projectId,
      actionId: 'a',
      actionName: 'q',
      state: 'queued',
      tty: true,
      command: { executable: 'sh', args: [], cwd: directory, useShell: false },
    });
    expect(() => service.sendInput(record.id, 'x')).toThrowError(
      expect.objectContaining({ code: 'NOT_RUNNING' }),
    );
  });

  it('refuses tty runs and reruns when pseudo-terminals are switched off', async () => {
    await service.close();
    service = build(false);
    const run = shellAction('Off', 'echo hi');
    expect(() => service.startAction(run.id, { tty: true })).toThrow(TtyUnavailableError);
    expect(service.list()).toHaveLength(0);

    const former = executions.createExecution({
      projectId,
      actionId: run.id,
      actionName: 'Off',
      state: 'succeeded',
      tty: true,
      command: { executable: 'sh', args: ['-c', 'echo hi'], cwd: directory, useShell: false },
    });
    expect(() => service.rerun(former.id)).toThrow(TtyUnavailableError);

    // Pipe runs are unaffected.
    const piped = service.startAction(run.id);
    expect(piped.tty).toBe(false);
    await waitFor(() => finished(piped.id), 'pipe finished');
  });

  it('closes a tty execution left running by a previous backend as failed/INTERRUPTED', () => {
    const left = executions.createExecution({
      projectId,
      actionId: 'a',
      actionName: 'left',
      state: 'running',
      tty: true,
      command: { executable: 'sh', args: [], cwd: directory, useShell: false },
    });
    expect(service.recoverOnStartup()).toBe(1);
    expect(service.get(left.id)).toMatchObject({
      state: 'failed',
      signal: 'INTERRUPTED',
      tty: true,
    });
  });
});
