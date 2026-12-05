import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExecutionScheduler, WorkflowValidationError, type WorkflowNode } from '@dwp/core';
import { NodeProcessDriver } from '@dwp/host';
import {
  ExecutionsRepository,
  openDatabase,
  ProjectsRepository,
  WorkflowsRepository,
  type WorkflowRunRecord,
} from '@dwp/storage';
import { ExecutionRunner } from '../../src/executions/execution-runner';
import { LogStore } from '../../src/executions/log-store';
import { ExecutionService } from '../../src/executions/service';
import { WorkflowsService, type WorkflowEvent } from '../../src/workflows/service';

async function waitFor<T>(read: () => T | undefined | false, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('WorkflowsService', () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let executions: ExecutionService;
  let service: WorkflowsService;
  let repository: WorkflowsRepository;
  let events: WorkflowEvent[];
  let projectId: string;

  const environment = () => ({ PATH: process.env.PATH ?? '' });

  /** A script node running `code` with node; extra arguments follow as process.argv[1...]. */
  const script = (
    id: string,
    code: string,
    args: string[] = [],
    extra: Partial<WorkflowNode> = {},
  ): WorkflowNode => ({
    id,
    type: 'script',
    script: { executable: process.execPath, args: ['-e', code, ...args] },
    ...extra,
  });
  const link = (...pairs: [string, string][]) => pairs.map(([from, to]) => ({ from, to }));
  const flag = (name: string) => join(directory, name);

  function createWorkflow(
    nodes: WorkflowNode[],
    edges: { from: string; to: string }[] = [],
    name = `wf-${Math.random().toString(36).slice(2)}`,
  ) {
    return service.create({ name, projectId, definition: { nodes, edges } });
  }

  async function runToEnd(workflowId: string): Promise<{
    run: WorkflowRunRecord;
    nodes: Record<string, ReturnType<WorkflowsService['listNodeRuns']>[number]>;
  }> {
    const queued = service.run(workflowId);
    const run = await service.waitForRun(queued.id);
    const nodes = Object.fromEntries(
      service.listNodeRuns(run.id).map((node) => [node.nodeId, node]),
    );
    return { run, nodes };
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-workflows-'));
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    repository = new WorkflowsRepository(database);
    events = [];
    projectId = projects.createProject({ name: 'Demo', path: directory }).id;
    executions = new ExecutionService({
      projects,
      executions: new ExecutionsRepository(database),
      runner: new ExecutionRunner(new NodeProcessDriver(), {
        gracePeriodMs: 100,
        batchIntervalMs: 10,
      }),
      logStore: new LogStore(join(directory, '.logs')),
      scheduler: new ExecutionScheduler({ maxConcurrent: 4 }),
      environment,
    });
    service = new WorkflowsService({
      repository,
      executions,
      runner: new ExecutionRunner(new NodeProcessDriver(), { gracePeriodMs: 100 }),
      projects,
      environment,
      pollIntervalMs: 10,
      publish: (event) => events.push(event),
    });
  });

  afterEach(async () => {
    await service.close();
    await executions.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('runs A -> (B, C in parallel) -> D with real processes', async () => {
    // B and C wait for each other's flag: they can only finish if they really run together.
    const rendezvous = (mine: string) =>
      `const fs=require('fs');fs.writeFileSync(process.argv[1],'x');` +
      `const t=Date.now();while(!fs.existsSync(process.argv[2])){` +
      `if(Date.now()-t>8000)process.exit(3);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20)}` +
      `console.log('${mine}-done')`;
    const workflow = createWorkflow(
      [
        script('a', "console.log('a-done')"),
        script('b', rendezvous('b'), [flag('b.flag'), flag('c.flag')]),
        script('c', rendezvous('c'), [flag('c.flag'), flag('b.flag')]),
        script('d', "console.log('d-done')"),
      ],
      link(['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']),
    );

    const queued = service.run(workflow.id);
    expect(queued.state).toBe('queued');
    expect(service.getRun(queued.id)?.nodes.map((node) => node.state)).toEqual([
      'pending',
      'pending',
      'pending',
      'pending',
    ]);
    const { run, nodes } = await runToEnd(workflow.id);
    await service.waitForRun(queued.id);

    expect(service.getRun(queued.id)?.run.state).toBe('succeeded');
    expect(run.state).toBe('succeeded');
    expect(nodes.a).toMatchObject({ state: 'succeeded', exitCode: 0, output: 'a-done\n' });
    expect(nodes.b?.output).toBe('b-done\n');
    expect(nodes.c?.output).toBe('c-done\n');
    expect(nodes.d?.state).toBe('succeeded');
    expect(nodes.d?.startedAt).toBeGreaterThanOrEqual(
      Math.max(nodes.b?.endedAt ?? 0, nodes.c?.endedAt ?? 0),
    );
    expect(service.nodeOutput(run.id, 'a')).toMatchObject({ output: 'a-done\n', exitCode: 0 });

    // Realtime events cover run and node transitions.
    const types = events.map((event) => event.type);
    expect(types).toContain('run');
    expect(types).toContain('node');
    const runStates = events.flatMap((event) => (event.type === 'run' ? [event.run.state] : []));
    expect(runStates).toContain('queued');
    expect(runStates).toContain('running');
    expect(runStates.at(-1)).toBe('succeeded');
  });

  it('passes output, exit code and status as plain arguments and environment values', async () => {
    const hostile = 'a b; touch PWNED `touch PWNED` $(touch PWNED) \'q\' "d" *';
    const workflow = createWorkflow(
      [
        script('make', `console.log(${JSON.stringify(hostile)})`),
        script(
          'use',
          `const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({argv:process.argv.slice(2),env:process.env.FROM_A,status:process.env.STATUS}))`,
          [flag('seen.json'), '${nodes.make.output}', 'code=${nodes.make.exitCode}'],
          {
            env: { FROM_A: '${nodes.make.output}', STATUS: '${nodes.make.status}' },
          },
        ),
      ],
      link(['make', 'use']),
    );
    const { run } = await runToEnd(workflow.id);
    expect(run.state).toBe('succeeded');
    const seen = JSON.parse(await readFile(flag('seen.json'), 'utf8')) as {
      argv: string[];
      env: string;
      status: string;
    };
    expect(seen.argv).toEqual([hostile, 'code=0']);
    expect(seen.env).toBe(hostile);
    expect(seen.status).toBe('succeeded');
    expect(existsSync(flag('PWNED'))).toBe(false);
    expect(existsSync(join(process.cwd(), 'PWNED'))).toBe(false);
  });

  it('runs a failure handler and skips success dependants after a failing node', async () => {
    const workflow = createWorkflow(
      [
        script('build', "console.error('boom');process.exit(7)"),
        script('deploy', "console.log('deployed')"),
        script('alert', "console.log('alerted')", [], { condition: 'failure' }),
        script('code', "console.log('code-seven')", [], {
          condition: { expression: 'nodes.build.exitCode == 7' },
        }),
      ],
      link(['build', 'deploy'], ['build', 'alert'], ['build', 'code']),
    );
    const { run, nodes } = await runToEnd(workflow.id);
    expect(run.state).toBe('failed');
    expect(nodes.build).toMatchObject({ state: 'failed', exitCode: 7, error: 'boom' });
    expect(nodes.deploy).toMatchObject({
      state: 'skipped',
      reason: 'a dependency did not succeed',
    });
    expect(nodes.alert?.state).toBe('succeeded');
    expect(nodes.code?.state).toBe('succeeded');
  });

  it('retries a flaky node until it succeeds', async () => {
    const counter = flag('attempts.txt');
    const code =
      `const fs=require('fs');const f=process.argv[1];` +
      `const n=(fs.existsSync(f)?Number(fs.readFileSync(f,'utf8')):0)+1;fs.writeFileSync(f,String(n));` +
      `process.exit(n<3?1:0)`;
    const workflow = createWorkflow([
      script('flaky', code, [counter], { retry: { maxAttempts: 3 } }),
    ]);
    const { run, nodes } = await runToEnd(workflow.id);
    expect(run.state).toBe('succeeded');
    expect(nodes.flaky).toMatchObject({ state: 'succeeded', attempts: 3 });
    expect(await readFile(counter, 'utf8')).toBe('3');
  });

  it('times a node out, stops its process and skips its dependants', async () => {
    const workflow = createWorkflow(
      [
        script('slow', 'setInterval(()=>{},1000)', [], { timeoutMs: 400 }),
        script('after', "console.log('never')"),
      ],
      link(['slow', 'after']),
    );
    const started = Date.now();
    const { run, nodes } = await runToEnd(workflow.id);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(run.state).toBe('failed');
    expect(nodes.slow?.state).toBe('timed_out');
    expect(nodes.after?.state).toBe('skipped');
  });

  it('cancels a run mid-way: stops the whole process tree and skips the rest', async () => {
    // The script starts a grandchild, records both pids and then waits forever.
    const code =
      `const {spawn}=require('child_process');const fs=require('fs');` +
      `const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});` +
      `fs.writeFileSync(process.argv[1],JSON.stringify({parent:process.pid,child:child.pid}));` +
      `setInterval(()=>{},1000)`;
    const workflow = createWorkflow(
      [
        script('first', "console.log('ok')"),
        script('tree', code, [flag('pids.json')]),
        script('later', "console.log('never')"),
      ],
      link(['first', 'tree'], ['tree', 'later']),
    );
    const queued = service.run(workflow.id);
    const { parent, child } = await waitFor(() => {
      try {
        return JSON.parse(readFileSync(flag('pids.json'), 'utf8')) as {
          parent: number;
          child: number;
        };
      } catch {
        return undefined;
      }
    });
    expect(pidAlive(parent) && pidAlive(child)).toBe(true);

    const cancelled = await service.cancelRun(queued.id);
    expect(cancelled.state).toBe('cancelled');
    const nodes = Object.fromEntries(service.listNodeRuns(queued.id).map((n) => [n.nodeId, n]));
    expect(nodes.first?.state).toBe('succeeded');
    expect(nodes.tree?.state).toBe('cancelled');
    expect(nodes.later).toMatchObject({ state: 'skipped', reason: 'run cancelled' });
    await waitFor(() => !pidAlive(parent) && !pidAlive(child), 5000);
  });

  describe('action nodes', () => {
    const action = (name: string, code: string, extra: { maxAttempts?: number } = {}) =>
      projects.createAction({
        projectId,
        category: 'run',
        name,
        executable: process.execPath,
        args: ['-e', code],
        workingDirectory: directory,
        ...extra,
      });
    const actionNode = (id: string, actionId: string, extra: Partial<WorkflowNode> = {}) =>
      ({ id, type: 'action', actionId, ...extra }) as WorkflowNode;

    it('runs actions through the execution service and links the execution', async () => {
      const make = action('Make', "console.log('from-action')");
      const check = action('Check', "process.exit(process.env.GREETING==='from-action'?0:5)");
      const workflow = createWorkflow(
        [
          actionNode('make', make.id),
          actionNode('check', check.id, { env: { GREETING: '${nodes.make.output}' } }),
        ],
        link(['make', 'check']),
      );
      const { run, nodes } = await runToEnd(workflow.id);
      expect(run.state).toBe('succeeded');
      expect(nodes.make).toMatchObject({ state: 'succeeded', output: 'from-action\n' });
      const executionId = nodes.make?.executionId;
      expect(executionId).toBeTruthy();
      expect(executions.get(executionId as string)).toMatchObject({
        state: 'succeeded',
        actionId: make.id,
      });
      expect(nodes.check?.executionId).toBeTruthy();
      expect(nodes.check?.state).toBe('succeeded');
    });

    it('fails a node whose action is missing and cancels a running action execution', async () => {
      const missing = createWorkflow([actionNode('x', 'no-such-action')]);
      const { run, nodes } = await runToEnd(missing.id);
      expect(run.state).toBe('failed');
      expect(nodes.x?.error).toMatch(/Action not found/);

      const long = action('Long', 'setInterval(()=>{},1000)');
      const workflow = createWorkflow([actionNode('long', long.id)]);
      const queued = service.run(workflow.id);
      const executionId = await waitFor(
        () =>
          service.getRun(queued.id)?.nodes.find((n) => n.nodeId === 'long')?.executionId ??
          undefined,
      );
      await waitFor(() => executions.get(executionId)?.state === 'running');
      const cancelled = await service.cancelRun(queued.id);
      expect(cancelled.state).toBe('cancelled');
      expect(executions.get(executionId)?.state).toBe('cancelled');
    });
  });

  describe('safety', () => {
    it('rejects remote targets and invalid graphs when saving', () => {
      expect(() =>
        service.create({
          name: 'remote',
          definition: {
            nodes: [
              { id: 'a', type: 'script', script: { executable: 'ls' }, host: 'build.example' },
            ],
            edges: [],
          },
        }),
      ).toThrow(/Remote execution targets are not supported/);
      expect(() =>
        service.create({
          name: 'cycle',
          definition: {
            nodes: [
              { id: 'a', type: 'action', actionId: 'x' },
              { id: 'b', type: 'action', actionId: 'x' },
            ],
            edges: link(['a', 'b'], ['b', 'a']),
          },
        }),
      ).toThrow(WorkflowValidationError);
      expect(service.list()).toEqual([]);
    });

    it('refuses environment names that load code', () => {
      expect(() =>
        service.create({
          name: 'preload',
          definition: {
            nodes: [{ ...script('a', '1'), env: { LD_PRELOAD: '/tmp/x.so' } }],
            edges: [],
          },
        }),
      ).toThrow(/LD_PRELOAD/);
    });

    it('rejects an unknown project', () => {
      expect(() =>
        service.create({
          name: 'x',
          projectId: 'nope',
          definition: { nodes: [script('a', '1')], edges: [] },
        }),
      ).toThrow(/Project not found/);
    });

    it('keeps script working directories inside the project', async () => {
      const outside = await mkdtemp(join(tmpdir(), 'dwp-workflows-outside-'));
      try {
        const workflow = createWorkflow([
          {
            id: 'abs',
            type: 'script',
            script: {
              executable: process.execPath,
              args: ['-e', '1'],
              workingDirectory: outside,
            },
          },
          {
            id: 'rel',
            type: 'script',
            script: { executable: process.execPath, args: ['-e', '1'], workingDirectory: '../' },
          },
          {
            id: 'ok',
            type: 'script',
            script: { executable: process.execPath, args: ['-e', '1'], workingDirectory: '.' },
          },
        ]);
        const { nodes } = await runToEnd(workflow.id);
        expect(nodes.abs?.state).toBe('failed');
        expect(nodes.abs?.error).toMatch(/outside the project/);
        expect(nodes.rel?.error).toMatch(/outside the project/);
        expect(nodes.ok?.state).toBe('succeeded');
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });

    it('does not use a shell and only exposes allowlisted environment variables', async () => {
      process.env.WORKFLOW_TEST_SECRET = 'leak';
      try {
        await writeFile(flag('seen-env.json'), '');
        const workflow = createWorkflow([
          script(
            'env',
            `require('fs').writeFileSync(process.argv[1],JSON.stringify({secret:process.env.WORKFLOW_TEST_SECRET??null}))`,
            [flag('seen-env.json')],
          ),
          {
            id: 'noshell',
            type: 'script',
            // "echo hi && touch SHELLED" would only be interpreted by a shell.
            script: { executable: 'echo', args: ['hi', '&&', 'touch', flag('SHELLED')] },
          },
        ]);
        const { run, nodes } = await runToEnd(workflow.id);
        expect(run.state).toBe('succeeded');
        expect(JSON.parse(await readFile(flag('seen-env.json'), 'utf8'))).toEqual({ secret: null });
        expect(nodes.noshell?.output).toBe(`hi && touch ${flag('SHELLED')}\n`);
        expect(existsSync(flag('SHELLED'))).toBe(false);
      } finally {
        delete process.env.WORKFLOW_TEST_SECRET;
      }
    });
  });

  describe('lifecycle', () => {
    it('keeps runs, node runs and the definition snapshot after the workflow is deleted', async () => {
      const workflow = createWorkflow([script('a', "console.log('kept')")], [], 'Temporary');
      const { run } = await runToEnd(workflow.id);
      expect(service.delete(workflow.id)).toBe(true);
      expect(service.get(workflow.id)).toBeNull();
      expect(() => service.run(workflow.id)).toThrow(/Workflow not found/);

      expect(service.getRun(run.id)?.run).toMatchObject({
        workflowId: workflow.id,
        workflowName: 'Temporary',
        state: 'succeeded',
      });
      expect(service.getRun(run.id)?.nodes[0]?.output).toBe('kept\n');
      expect(service.listRuns({ workflowId: workflow.id })).toHaveLength(1);
      expect((service.getRun(run.id)?.run.definition as { nodes: unknown[] }).nodes).toHaveLength(
        1,
      );
    });

    it('updates definitions with validation and lists templates', () => {
      const workflow = service.create({
        name: 'T',
        isTemplate: true,
        definition: { nodes: [script('a', '1')], edges: [] },
      });
      expect(service.list({ templates: true })).toHaveLength(1);
      expect(() => service.update(workflow.id, { definition: { nodes: [], edges: [] } })).toThrow(
        WorkflowValidationError,
      );
      const updated = service.update(workflow.id, { name: 'T2', isTemplate: false });
      expect(updated).toMatchObject({ name: 'T2', isTemplate: false });
    });

    it('closes runs left running by a previous backend and stops active runs on close', async () => {
      const workflow = createWorkflow([script('a', 'setInterval(()=>{},1000)')]);
      const queued = service.run(workflow.id);
      await waitFor(() => service.getRun(queued.id)?.nodes[0]?.state === 'running');
      await service.close();
      expect(service.getRun(queued.id)?.run.state).toBe('cancelled');

      const stale = repository.createRun({
        workflow: { ...workflow, definition: workflow.definition },
        nodeIds: ['a'],
      });
      repository.updateRun(stale.id, { state: 'running' });
      expect(service.recoverOnStartup()).toBe(1);
      expect(service.getRun(stale.id)?.run.state).toBe('failed');
    });
  });
});
