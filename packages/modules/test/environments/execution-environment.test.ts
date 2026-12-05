import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EnvRequiredMissingError, ExecutionScheduler } from '@dwp/core';
import { NodeProcessDriver } from '@dwp/host';
import {
  EnvironmentsRepository,
  ExecutionsRepository,
  openDatabase,
  ProjectsRepository,
  SecretBox,
} from '@dwp/storage';
import { EnvironmentsService } from '../../src/environments/service';
import { ExecutionRunner } from '../../src/executions/execution-runner';
import { LogStore } from '../../src/executions/log-store';
import { ExecutionService } from '../../src/executions/service';

const SECRET = 'real-secret-value-9f3a';

async function waitFor<T>(read: () => T | undefined | false, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('ExecutionService with environment profiles', () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let executions: ExecutionsRepository;
  let envRepo: EnvironmentsRepository;
  let environments: EnvironmentsService;
  let service: ExecutionService;
  let projectId: string;
  let counter = 0;

  /** Writes the requested variables as JSON to a file so the test can read what the child saw. */
  function dumpAction(name: string) {
    const out = join(directory, `out-${(counter += 1)}.json`);
    const script =
      'const k = process.argv.slice(1); const o = {}; for (const n of k) o[n] = process.env[n] ?? null;' +
      `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(o));`;
    const action = projects.createAction({
      projectId,
      category: 'run',
      name,
      executable: process.execPath,
      args: ['-e', script, 'API_KEY', 'MODE', 'LAYER', 'ONLY_HOST'],
      workingDirectory: directory,
    });
    return { action, out };
  }

  const finished = (id: string) => {
    const record = service.get(id);
    return record && ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(record.state)
      ? record
      : undefined;
  };

  const run = (start: () => { id: string }) => {
    const { id } = start();
    return waitFor(() => finished(id));
  };

  const seen = async (out: string) =>
    JSON.parse(await readFile(out, 'utf8')) as Record<string, string | null>;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-exec-env-'));
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    executions = new ExecutionsRepository(database);
    envRepo = new EnvironmentsRepository(database, new SecretBox(randomBytes(32)));
    environments = new EnvironmentsService({ repository: envRepo });
    projectId = projects.createProject({ name: 'Demo', path: directory }).id;
    service = new ExecutionService({
      projects,
      executions,
      runner: new ExecutionRunner(new NodeProcessDriver(), {
        gracePeriodMs: 100,
        batchIntervalMs: 10,
      }),
      logStore: new LogStore(join(directory, 'logs')),
      scheduler: new ExecutionScheduler({ maxConcurrent: 4 }),
      environment: () => ({ PATH: process.env.PATH ?? '', ONLY_HOST: 'from-host', LAYER: 'host' }),
      environments,
    });
  });

  afterEach(async () => {
    await service.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('the child process sees real values while snapshot, record and logs hold only the mask', async () => {
    const { action, out } = dumpAction('dump');
    const profile = environments.createProfile({ name: 'Prod' });
    environments.setVariable(profile.id, { key: 'API_KEY', value: SECRET, secret: true });
    environments.setVariable(profile.id, { key: 'MODE', value: 'production' });
    environments.selectProfileForAction(action.id, profile.id);

    const started = service.startAction(action.id);
    const done = await waitFor(() => finished(started.id));
    expect(done.state).toBe('succeeded');

    expect(await seen(out)).toEqual({
      API_KEY: SECRET,
      MODE: 'production',
      LAYER: 'host',
      ONLY_HOST: 'from-host',
    });
    expect(done.environment.API_KEY).toBe('***');
    expect(done.environment.MODE).toBe('production');
    const persisted = JSON.stringify(executions.getExecution(done.id));
    expect(persisted).not.toContain(SECRET);
    expect(JSON.stringify(service.get(done.id))).not.toContain(SECRET);
    expect(JSON.stringify(service.readOutput(done.id))).not.toContain(SECRET);
    expect(
      JSON.stringify(database.prepare('SELECT env_snapshot_json FROM executions').all()),
    ).not.toContain(SECRET);
  });

  it('changing a profile between runs yields different snapshots; the old execution is unchanged', async () => {
    const { action, out } = dumpAction('dump');
    const profile = environments.createProfile({ name: 'Dev' });
    environments.setVariable(profile.id, { key: 'MODE', value: 'one' });
    environments.setVariable(profile.id, { key: 'API_KEY', value: 'k1', secret: true });
    environments.selectProfileForAction(action.id, profile.id);

    const first = await run(() => service.startAction(action.id));
    const beforeEdit = JSON.stringify(executions.getExecution(first.id));
    expect(first.environment.MODE).toBe('one');
    expect((await seen(out)).MODE).toBe('one');

    environments.setVariable(profile.id, { key: 'MODE', value: 'two' });
    environments.setVariable(profile.id, { key: 'API_KEY', value: 'k2', secret: true });

    const second = await run(() => service.startAction(action.id));
    expect(second.environment.MODE).toBe('two');
    expect(await seen(out)).toMatchObject({ MODE: 'two', API_KEY: 'k2' });

    expect(second.id).not.toBe(first.id);
    expect(JSON.stringify(executions.getExecution(first.id))).toBe(beforeEdit);
    expect(service.get(first.id)?.environment.MODE).toBe('one');
  });

  it('rerun resolves the current profile into a new execution and leaves the original alone', async () => {
    const { action, out } = dumpAction('dump');
    const profile = environments.createProfile({ name: 'Dev' });
    environments.setVariable(profile.id, { key: 'MODE', value: 'one' });
    environments.selectProfileForAction(action.id, profile.id);
    const first = await run(() => service.startAction(action.id));

    environments.setVariable(profile.id, { key: 'MODE', value: 'two' });
    const rerun = await run(() => service.rerun(first.id));
    expect(rerun.rerunOf).toBe(first.id);
    expect(rerun.environment.MODE).toBe('two');
    expect((await seen(out)).MODE).toBe('two');
    expect(service.get(first.id)?.environment.MODE).toBe('one');
  });

  it('an action without a profile behaves as before: host environment only, pattern-masked secrets', async () => {
    const { action, out } = dumpAction('dump');
    const done = await run(() => service.startAction(action.id));
    expect(await seen(out)).toEqual({
      API_KEY: null,
      MODE: null,
      LAYER: 'host',
      ONLY_HOST: 'from-host',
    });
    expect(Object.keys(done.environment).sort()).toEqual(['LAYER', 'ONLY_HOST', 'PATH']);
  });

  it('applies project < profile < action override < run override through the real pipeline', async () => {
    const { action, out } = dumpAction('dump');
    const profile = environments.createProfile({ name: 'P' });
    environments.setVariable(profile.id, { key: 'LAYER', value: 'profile' });
    environments.selectProfileForAction(action.id, profile.id);
    const projectVars = environments.scopedProfile('project', projectId);
    environments.setVariable(projectVars.id, { key: 'LAYER', value: 'project' });
    environments.setVariable(projectVars.id, { key: 'MODE', value: 'project' });

    let done = await run(() => service.startAction(action.id));
    expect(await seen(out)).toMatchObject({ LAYER: 'profile', MODE: 'project' });
    expect(done.state).toBe('succeeded');

    const actionVars = environments.scopedProfile('action', action.id);
    environments.setVariable(actionVars.id, { key: 'LAYER', value: 'action' });
    done = await run(() => service.startAction(action.id));
    expect((await seen(out)).LAYER).toBe('action');

    done = await run(() => service.startAction(action.id, { envOverrides: { LAYER: 'run' } }));
    expect((await seen(out)).LAYER).toBe('run');
    expect(done.environment.LAYER).toBe('run');
  });

  it('refuses to start when a required variable is missing, without creating an execution', () => {
    const { action } = dumpAction('dump');
    const profile = environments.createProfile({ name: 'P' });
    environments.setVariable(profile.id, { key: 'API_KEY', required: true, secret: true });
    environments.selectProfileForAction(action.id, profile.id);
    try {
      service.startAction(action.id);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvRequiredMissingError);
      expect((error as EnvRequiredMissingError).keys).toEqual(['API_KEY']);
    }
    expect(service.list()).toHaveLength(0);
  });

  it('keeps the environment fixed for retries even if the profile changes while queued', async () => {
    const out = join(directory, 'retry.log');
    const action = projects.createAction({
      projectId,
      category: 'run',
      name: 'retry',
      executable: process.execPath,
      args: [
        '-e',
        `require('fs').appendFileSync(${JSON.stringify(out)}, process.env.MODE + '\\n'); process.exit(1)`,
      ],
      workingDirectory: directory,
      maxAttempts: 2,
    });
    const profile = environments.createProfile({ name: 'P' });
    environments.setVariable(profile.id, { key: 'MODE', value: 'first' });
    environments.selectProfileForAction(action.id, profile.id);
    const started = service.startAction(action.id);
    environments.setVariable(profile.id, { key: 'MODE', value: 'changed' });
    await waitFor(() => finished(started.id));
    expect((await readFile(out, 'utf8')).trim().split('\n')).toEqual(['first', 'first']);
  });
});
