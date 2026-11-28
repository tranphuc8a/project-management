import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  WorkflowDto,
  WorkflowNodeOutputDto,
  WorkflowRunDetailDto,
  WorkflowRunDto,
  WorkflowValidationResultDto,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiFixture, LONG_RUNNING_SCRIPT, type ApiFixture } from '../helpers/api-fixture';
import { expectApiError, isAlive, OrchestrationHelper, waitUntil } from '../helpers/orchestration';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

interface TestNode {
  id: string;
  type: 'script' | 'action';
  script?: { executable: string; args?: string[]; workingDirectory?: string };
  actionId?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  retry?: { maxAttempts: number; delayMs?: number };
  condition?: string | { expression: string };
  allowFailure?: boolean;
}

describe('workflow API routes', () => {
  let fixture: ApiFixture;
  let helper: OrchestrationHelper;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);
  const flag = (name: string) => join(helper.markerDir, name);

  beforeEach(async () => {
    fixture = await createApiFixture();
    helper = await OrchestrationHelper.create(fixture);
  });

  afterEach(async () => {
    await fixture.close();
    await helper.cleanup();
  });

  /** A script node running `code` with node; extra arguments follow as process.argv[1...]. */
  const script = (
    id: string,
    code: string,
    args: string[] = [],
    extra: Partial<TestNode> = {},
  ): TestNode => ({
    id,
    type: 'script',
    script: { executable: process.execPath, args: ['-e', code, ...args] },
    ...extra,
  });
  const link = (...pairs: [string, string][]) => pairs.map(([from, to]) => ({ from, to }));

  async function createWorkflow(
    nodes: TestNode[],
    edges: { from: string; to: string }[] = [],
    extra: Record<string, unknown> = {},
  ): Promise<WorkflowDto> {
    const response = await api('POST', '/api/v1/workflows', {
      name: `wf-${Math.random().toString(36).slice(2)}`,
      projectId: fixture.projectId,
      definition: { nodes, edges },
      ...extra,
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json().data as WorkflowDto;
  }

  async function startRun(workflowId: string): Promise<WorkflowRunDto> {
    const response = await api('POST', `/api/v1/workflows/${workflowId}/run`);
    expect(response.statusCode, response.body).toBe(202);
    return response.json().data as WorkflowRunDto;
  }

  async function runDetail(runId: string): Promise<WorkflowRunDetailDto> {
    const response = await api('GET', `/api/v1/workflow-runs/${runId}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json().data as WorkflowRunDetailDto;
  }

  async function finishedRun(runId: string): Promise<WorkflowRunDetailDto> {
    return waitUntil(
      async () => {
        const detail = await runDetail(runId);
        return ['succeeded', 'failed', 'cancelled'].includes(detail.state) ? detail : undefined;
      },
      20_000,
      'the workflow run to finish',
    );
  }

  const nodesById = (detail: WorkflowRunDetailDto) =>
    Object.fromEntries(detail.nodes.map((node) => [node.nodeId, node]));

  async function runToEnd(nodes: TestNode[], edges: { from: string; to: string }[] = []) {
    const workflow = await createWorkflow(nodes, edges);
    const queued = await startRun(workflow.id);
    const detail = await finishedRun(queued.id);
    return { workflow, queued, detail, nodes: nodesById(detail) };
  }

  describe('definitions', () => {
    it('requires the local session', async () => {
      const response = await fixture.server.inject({ method: 'GET', url: '/api/v1/workflows' });
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.statusCode).toBeLessThan(500);
    });

    it('creates, lists, filters, reads, updates and deletes workflows', async () => {
      const nodes = [script('a', "console.log('a')")];
      const created = await createWorkflow(nodes, [], { name: 'Build', description: 'Builds' });
      expect(created).toMatchObject({
        name: 'Build',
        description: 'Builds',
        projectId: fixture.projectId,
        isTemplate: false,
        definition: { nodes: [{ id: 'a', type: 'script' }], edges: [] },
      });
      const template = await createWorkflow(nodes, [], {
        name: 'Template',
        isTemplate: true,
        projectId: null,
      });

      const all = (await api('GET', '/api/v1/workflows')).json().data as WorkflowDto[];
      expect(all.map((entry) => entry.name).sort()).toEqual(['Build', 'Template']);
      const templates = (await api('GET', '/api/v1/workflows?templates=true')).json()
        .data as WorkflowDto[];
      expect(templates.map((entry) => entry.id)).toEqual([template.id]);
      const regular = (await api('GET', '/api/v1/workflows?templates=false')).json()
        .data as WorkflowDto[];
      expect(regular.map((entry) => entry.id)).toEqual([created.id]);
      const ofProject = (
        await api('GET', `/api/v1/workflows?projectId=${fixture.projectId}`)
      ).json().data as WorkflowDto[];
      expect(ofProject.map((entry) => entry.id)).toEqual([created.id]);
      expect((await api('GET', '/api/v1/workflows?templates=maybe')).statusCode).toBe(400);

      expect((await api('GET', `/api/v1/workflows/${created.id}`)).json().data).toMatchObject({
        id: created.id,
      });
      const patched = await api('PATCH', `/api/v1/workflows/${created.id}`, {
        name: 'Build 2',
        definition: {
          nodes: [script('a', '1'), script('b', '2')],
          edges: link(['a', 'b']),
        },
      });
      expect(patched.statusCode, patched.body).toBe(200);
      expect(patched.json().data).toMatchObject({
        name: 'Build 2',
        definition: { nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }] },
      });

      expect((await api('DELETE', `/api/v1/workflows/${created.id}`)).statusCode).toBe(204);
      expectApiError(
        await api('GET', `/api/v1/workflows/${created.id}`),
        404,
        'NOT_FOUND',
        'WORKFLOW_NOT_FOUND',
      );
      expectApiError(
        await api('DELETE', `/api/v1/workflows/${created.id}`),
        404,
        'NOT_FOUND',
        'WORKFLOW_NOT_FOUND',
      );
      expectApiError(
        await api('PATCH', `/api/v1/workflows/${created.id}`, { name: 'x' }),
        404,
        'NOT_FOUND',
        'WORKFLOW_NOT_FOUND',
      );
    });

    it('rejects malformed bodies, duplicate names and unknown projects', async () => {
      const nodes = [script('a', '1')];
      expect(
        (await api('POST', '/api/v1/workflows', { name: '', definition: { nodes } })).statusCode,
      ).toBe(400);
      expect((await api('POST', '/api/v1/workflows', { name: 'x' })).statusCode).toBe(400);
      const created = await createWorkflow(nodes, [], { name: 'Same' });
      expectApiError(
        await api('POST', '/api/v1/workflows', { name: 'Same', definition: { nodes } }),
        409,
        'CONFLICT',
        'WORKFLOW_NAME_CONFLICT',
      );
      expect((await api('PATCH', `/api/v1/workflows/${created.id}`, {})).statusCode).toBe(400);
      const details = expectApiError(
        await api('POST', '/api/v1/workflows', {
          name: 'Orphan',
          projectId: 'no-such-project',
          definition: { nodes },
        }),
        422,
        'VALIDATION_FAILED',
        'WORKFLOW_INVALID',
      );
      expect(details.issues).toEqual([
        { path: 'projectId', message: expect.stringContaining('Project not found') },
      ]);
    });

    it('rejects invalid and remote definitions on save with issues, and keeps the stored definition', async () => {
      const created = await createWorkflow([script('a', '1')], [], { name: 'Keep' });
      const remote = expectApiError(
        await api('POST', '/api/v1/workflows', {
          name: 'Remote',
          definition: {
            nodes: [
              { id: 'a', type: 'script', script: { executable: 'ls' }, host: 'build.example' },
            ],
            edges: [],
          },
        }),
        422,
        'VALIDATION_FAILED',
        'WORKFLOW_INVALID',
      );
      expect(JSON.stringify(remote.issues)).toMatch(/Remote execution targets are not supported/);
      expect(
        (remote.issues as { path: string }[]).some((issue) => issue.path.startsWith('nodes[0]')),
      ).toBe(true);

      const cycle = expectApiError(
        await api('PATCH', `/api/v1/workflows/${created.id}`, {
          definition: {
            nodes: [script('a', '1'), script('b', '1')],
            edges: link(['a', 'b'], ['b', 'a']),
          },
        }),
        422,
        'VALIDATION_FAILED',
        'WORKFLOW_INVALID',
      );
      expect((cycle.issues as unknown[]).length).toBeGreaterThan(0);
      const after = (await api('GET', `/api/v1/workflows/${created.id}`)).json()
        .data as WorkflowDto;
      expect(after.definition.nodes).toHaveLength(1);
      expect((await api('GET', '/api/v1/workflows')).json().data).toHaveLength(1);
    });
  });

  describe('validation', () => {
    const validate = async (definition: unknown): Promise<WorkflowValidationResultDto> => {
      const response = await api('POST', '/api/v1/workflows/validate', { definition });
      expect(response.statusCode, response.body).toBe(200);
      return response.json().data as WorkflowValidationResultDto;
    };

    it('accepts a valid definition without saving anything', async () => {
      expect(
        await validate({
          nodes: [script('a', '1'), script('b', '1')],
          edges: link(['a', 'b']),
        }),
      ).toEqual({ valid: true, issues: [] });
      expect((await api('GET', '/api/v1/workflows')).json().data).toEqual([]);
    });

    it('reports every problem with its path and message', async () => {
      const cycle = await validate({
        nodes: [script('a', '1'), script('b', '1')],
        edges: link(['a', 'b'], ['b', 'a']),
      });
      expect(cycle.valid).toBe(false);
      expect(cycle.issues.length).toBeGreaterThan(0);
      for (const issue of cycle.issues) {
        expect(issue).toEqual({ path: expect.any(String), message: expect.any(String) });
      }

      const unknownEdge = await validate({
        nodes: [script('a', '1')],
        edges: link(['a', 'ghost']),
      });
      expect(unknownEdge.valid).toBe(false);
      expect(JSON.stringify(unknownEdge.issues)).toContain('ghost');

      const preload = await validate({
        nodes: [script('a', '1', [], { env: { LD_PRELOAD: '/tmp/x.so' } })],
        edges: [],
      });
      expect(preload.issues).toEqual([
        { path: 'nodes[0].env.LD_PRELOAD', message: expect.stringContaining('LD_PRELOAD') },
      ]);

      const several = await validate({
        nodes: [
          { id: 'a', type: 'action' },
          { id: 'bad id', type: 'script' },
        ],
        edges: [],
      });
      expect(several.issues.length).toBeGreaterThanOrEqual(2);
    });

    it('rejects remote targets however they are spelled', async () => {
      for (const property of ['host', 'url', 'ssh', 'server', 'target', 'remote']) {
        const result = await validate({
          nodes: [{ ...script('a', '1'), [property]: 'build.example.com' }],
          edges: [],
        });
        expect(result.valid, property).toBe(false);
        expect(JSON.stringify(result.issues), property).toMatch(/Remote execution targets/);
      }
      expect((await api('POST', '/api/v1/workflows/validate', {})).statusCode).toBe(400);
    });
  });

  describe('runs', () => {
    it('runs A -> (B, C in parallel) -> D with real processes and answers 202 at once', async () => {
      // B and C wait for each other's flag: they can only finish if they really run together.
      const rendezvous = (mine: string) =>
        `const fs=require('fs');fs.writeFileSync(process.argv[1],'x');` +
        `const t=Date.now();while(!fs.existsSync(process.argv[2])){` +
        `if(Date.now()-t>8000)process.exit(3);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20)}` +
        `console.log('${mine}-done')`;
      const workflow = await createWorkflow(
        [
          script('a', "console.log('a-done')"),
          script('b', rendezvous('b'), [flag('b.flag'), flag('c.flag')]),
          script('c', rendezvous('c'), [flag('c.flag'), flag('b.flag')]),
          script('d', "console.log('d-done')"),
        ],
        link(['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']),
      );

      const queued = await startRun(workflow.id);
      expect(queued).toMatchObject({
        workflowId: workflow.id,
        workflowName: workflow.name,
        projectId: fixture.projectId,
        state: 'queued',
      });
      const detail = await finishedRun(queued.id);
      expect(detail.state).toBe('succeeded');
      expect(detail.definition.nodes.map((node) => node.id)).toEqual(['a', 'b', 'c', 'd']);
      const nodes = nodesById(detail);
      expect(nodes.a).toMatchObject({ state: 'succeeded', exitCode: 0, output: 'a-done\n' });
      expect(nodes.b?.output).toBe('b-done\n');
      expect(nodes.c?.output).toBe('c-done\n');
      expect(nodes.d?.state).toBe('succeeded');
      expect(nodes.a?.endedAt).toBeLessThanOrEqual(nodes.b?.startedAt ?? 0);
      expect(nodes.d?.startedAt).toBeGreaterThanOrEqual(
        Math.max(nodes.b?.endedAt ?? 0, nodes.c?.endedAt ?? 0),
      );

      const output = await api('GET', `/api/v1/workflow-runs/${queued.id}/nodes/b/output`);
      expect(output.statusCode).toBe(200);
      expect(output.json().data as WorkflowNodeOutputDto).toEqual({
        runId: queued.id,
        nodeId: 'b',
        executionId: null,
        state: 'succeeded',
        exitCode: 0,
        output: 'b-done\n',
      });

      const list = (await api('GET', `/api/v1/workflow-runs?workflowId=${workflow.id}`)).json();
      expect(list.data.map((entry: WorkflowRunDto) => entry.id)).toEqual([queued.id]);
      expect(list.nextCursor).toBeNull();
      expect(
        (await api('GET', `/api/v1/workflow-runs?workflowId=${workflow.id}&state=failed`)).json()
          .data,
      ).toEqual([]);
      expect((await api('GET', `/api/v1/workflow-runs?state=succeeded`)).json().data).toHaveLength(
        1,
      );
      expect((await api('GET', '/api/v1/workflow-runs?state=bogus')).statusCode).toBe(400);
    });

    it('paginates runs, newest first', async () => {
      const workflow = await createWorkflow([script('a', '1')]);
      const ids: string[] = [];
      for (let index = 0; index < 3; index += 1) {
        const queued = await startRun(workflow.id);
        await finishedRun(queued.id);
        ids.push(queued.id);
      }
      const page = (await api('GET', '/api/v1/workflow-runs?limit=2')).json();
      expect(page.data.map((run: WorkflowRunDto) => run.id)).toEqual([ids[2], ids[1]]);
      expect(page.nextCursor).toBe('2');
      const rest = (await api('GET', '/api/v1/workflow-runs?limit=2&offset=2')).json();
      expect(rest.data.map((run: WorkflowRunDto) => run.id)).toEqual([ids[0]]);
      expect(rest.nextCursor).toBeNull();
    });

    it('runs failure handlers on failure and skips success dependants', async () => {
      const { detail, nodes } = await runToEnd(
        [
          script('build', "console.error('boom');process.exit(7)"),
          script('deploy', "console.log('deployed')"),
          script('alert', "console.log('alerted')", [], { condition: 'failure' }),
          script('code', "console.log('code-seven')", [], {
            condition: { expression: 'nodes.build.exitCode == 7' },
          }),
          script('never', "console.log('never')", [], {
            condition: { expression: 'nodes.build.exitCode == 0' },
          }),
        ],
        link(['build', 'deploy'], ['build', 'alert'], ['build', 'code'], ['build', 'never']),
      );
      expect(detail.state).toBe('failed');
      expect(nodes.build).toMatchObject({ state: 'failed', exitCode: 7, error: 'boom' });
      expect(nodes.deploy).toMatchObject({
        state: 'skipped',
        reason: 'a dependency did not succeed',
        reasonCode: 'dependency_not_succeeded',
      });
      // script stderr is data: it keeps its text and gets no code
      expect(nodes.build).not.toHaveProperty('errorCode');
      expect(nodes.alert?.state).toBe('succeeded');
      expect(nodes.code?.state).toBe('succeeded');
      expect(nodes.never?.state).toBe('skipped');
    });

    it('does not fail the run for a node allowed to fail', async () => {
      const { detail, nodes } = await runToEnd(
        [
          script('flaky', 'process.exit(2)', [], { allowFailure: true }),
          script('after', "console.log('ok')", [], { condition: 'always' }),
        ],
        link(['flaky', 'after']),
      );
      expect(nodes.flaky?.state).toBe('failed');
      expect(nodes.after?.state).toBe('succeeded');
      expect(detail.state).toBe('succeeded');
    });

    it('retries a flaky node until it succeeds', async () => {
      const counter = flag('attempts.txt');
      const code =
        `const fs=require('fs');const f=process.argv[1];` +
        `const n=(fs.existsSync(f)?Number(fs.readFileSync(f,'utf8')):0)+1;fs.writeFileSync(f,String(n));` +
        `process.exit(n<3?1:0)`;
      const { detail, nodes } = await runToEnd([
        script('flaky', code, [counter], { retry: { maxAttempts: 3 } }),
      ]);
      expect(detail.state).toBe('succeeded');
      expect(nodes.flaky).toMatchObject({ state: 'succeeded', attempts: 3 });
      expect(await readFile(counter, 'utf8')).toBe('3');

      // Without enough attempts the node (and run) fail after exactly that many tries.
      const exhausted = await runToEnd([
        script('hopeless', 'process.exit(1)', [], { retry: { maxAttempts: 2 } }),
      ]);
      expect(exhausted.nodes.hopeless).toMatchObject({ state: 'failed', attempts: 2 });
      expect(exhausted.detail.state).toBe('failed');
    });

    it('times a node out, stops its process and skips its dependants', async () => {
      const started = Date.now();
      const { detail, nodes } = await runToEnd(
        [
          script('slow', 'setInterval(()=>{},1000)', [], { timeoutMs: 400 }),
          script('after', "console.log('never')"),
        ],
        link(['slow', 'after']),
      );
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(detail.state).toBe('failed');
      expect(nodes.slow?.state).toBe('timed_out');
      expect(nodes.after?.state).toBe('skipped');
    });

    it('passes output, exit code and status as plain arguments and environment values', async () => {
      const hostile = 'a b; touch PWNED `touch PWNED` $(touch PWNED) \'q\' "d" *';
      const { detail } = await runToEnd(
        [
          script('make', `console.log(${JSON.stringify(hostile)})`),
          script(
            'use',
            `const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({argv:process.argv.slice(2),env:process.env.FROM_A,status:process.env.STATUS}))`,
            [flag('seen.json'), '${nodes.make.output}', 'code=${nodes.make.exitCode}'],
            { env: { FROM_A: '${nodes.make.output}', STATUS: '${nodes.make.status}' } },
          ),
        ],
        link(['make', 'use']),
      );
      expect(detail.state).toBe('succeeded');
      const seen = JSON.parse(await readFile(flag('seen.json'), 'utf8')) as {
        argv: string[];
        env: string;
        status: string;
      };
      expect(seen.argv).toEqual([hostile, 'code=0']);
      expect(seen.env).toBe(hostile);
      expect(seen.status).toBe('succeeded');
      expect(existsSync(flag('PWNED'))).toBe(false);
      expect(existsSync(join(fixture.projectPath, 'PWNED'))).toBe(false);
    });

    it('cancels a run mid-way: stops the whole process tree and skips the rest', async () => {
      // The script starts a grandchild, records both pids and then waits forever.
      const code =
        `const {spawn}=require('child_process');const fs=require('fs');` +
        `const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});` +
        `fs.writeFileSync(process.argv[1],JSON.stringify({parent:process.pid,child:child.pid}));` +
        `setInterval(()=>{},1000)`;
      const workflow = await createWorkflow(
        [
          script('first', "console.log('ok')"),
          script('tree', code, [flag('pids.json')]),
          script('later', "console.log('never')"),
        ],
        link(['first', 'tree'], ['tree', 'later']),
      );
      const queued = await startRun(workflow.id);
      const { parent, child } = await waitUntil(() => {
        try {
          return JSON.parse(readFileSync(flag('pids.json'), 'utf8')) as {
            parent: number;
            child: number;
          };
        } catch {
          return undefined;
        }
      });
      expect(isAlive(parent) && isAlive(child)).toBe(true);
      expect((await runDetail(queued.id)).state).toBe('running');

      const cancelled = await api('POST', `/api/v1/workflow-runs/${queued.id}/cancel`);
      expect(cancelled.statusCode, cancelled.body).toBe(200);
      const detail = cancelled.json().data as WorkflowRunDetailDto;
      expect(detail.state).toBe('cancelled');
      const nodes = nodesById(detail);
      expect(nodes.first?.state).toBe('succeeded');
      expect(nodes.tree?.state).toBe('cancelled');
      expect(nodes.later).toMatchObject({
        state: 'skipped',
        reason: 'run cancelled',
        reasonCode: 'run_cancelled',
      });
      await waitUntil(() => !isAlive(parent) && !isAlive(child), 5000, 'the tree to stop');

      // Cancelling a finished run changes nothing.
      const again = await api('POST', `/api/v1/workflow-runs/${queued.id}/cancel`);
      expect(again.statusCode).toBe(200);
      expect(again.json().data.state).toBe('cancelled');
      expectApiError(
        await api('POST', '/api/v1/workflow-runs/missing/cancel'),
        404,
        'NOT_FOUND',
        'WORKFLOW_RUN_NOT_FOUND',
      );
    });

    it('keeps runs, node runs and the definition snapshot after the workflow is deleted', async () => {
      const workflow = await createWorkflow([script('a', "console.log('kept')")], [], {
        name: 'Temporary',
      });
      const queued = await startRun(workflow.id);
      await finishedRun(queued.id);
      expect((await api('DELETE', `/api/v1/workflows/${workflow.id}`)).statusCode).toBe(204);
      expectApiError(
        await api('POST', `/api/v1/workflows/${workflow.id}/run`),
        404,
        'NOT_FOUND',
        'WORKFLOW_NOT_FOUND',
      );

      const detail = await runDetail(queued.id);
      expect(detail).toMatchObject({
        workflowId: workflow.id,
        workflowName: 'Temporary',
        state: 'succeeded',
      });
      expect(detail.definition.nodes).toHaveLength(1);
      expect(detail.nodes[0]?.output).toBe('kept\n');
      const list = (await api('GET', `/api/v1/workflow-runs?workflowId=${workflow.id}`)).json()
        .data as WorkflowRunDto[];
      expect(list).toHaveLength(1);
      expect(
        (await api('GET', `/api/v1/workflow-runs/${queued.id}/nodes/a/output`)).json().data.output,
      ).toBe('kept\n');
    });

    it('answers 404 for unknown runs and nodes', async () => {
      expectApiError(
        await api('GET', '/api/v1/workflow-runs/missing'),
        404,
        'NOT_FOUND',
        'WORKFLOW_RUN_NOT_FOUND',
      );
      expectApiError(
        await api('GET', '/api/v1/workflow-runs/missing/nodes/a/output'),
        404,
        'NOT_FOUND',
        'WORKFLOW_RUN_NOT_FOUND',
      );
      expectApiError(
        await api('POST', '/api/v1/workflows/missing/run'),
        404,
        'NOT_FOUND',
        'WORKFLOW_NOT_FOUND',
      );
      const { queued } = await runToEnd([script('a', '1')]);
      expectApiError(
        await api('GET', `/api/v1/workflow-runs/${queued.id}/nodes/ghost/output`),
        404,
        'NOT_FOUND',
        'WORKFLOW_NODE_NOT_FOUND',
      );
    });

    it('runs action nodes through real executions and links them to the node', async () => {
      const make = await fixture.createAction('Make', "console.log('from-action')");
      const check = await fixture.createAction(
        'Check',
        "process.exit(process.env.GREETING==='from-action'?0:5)",
      );
      const { detail, nodes } = await runToEnd(
        [
          { id: 'make', type: 'action', actionId: make },
          {
            id: 'check',
            type: 'action',
            actionId: check,
            env: { GREETING: '${nodes.make.output}' },
          },
        ],
        link(['make', 'check']),
      );
      expect(detail.state).toBe('succeeded');
      expect(nodes.make).toMatchObject({ state: 'succeeded', output: 'from-action\n' });
      const executionId = nodes.make?.executionId;
      expect(executionId).toEqual(expect.any(String));
      const execution = await api('GET', `/api/v1/executions/${executionId}`);
      expect(execution.json().data).toMatchObject({ state: 'succeeded', actionId: make });
      expect(nodes.check?.state).toBe('succeeded');
      expect(
        (await api('GET', `/api/v1/workflow-runs/${detail.id}/nodes/make/output`)).json().data,
      ).toMatchObject({ executionId, output: 'from-action\n' });
    });

    it('cancelling a run stops the execution of a running action node', async () => {
      const long = await fixture.createAction('Long', LONG_RUNNING_SCRIPT);
      const workflow = await createWorkflow([{ id: 'long', type: 'action', actionId: long }]);
      const queued = await startRun(workflow.id);
      const executionId = await waitUntil(async () => {
        const node = (await runDetail(queued.id)).nodes.find((entry) => entry.nodeId === 'long');
        return node?.executionId ?? undefined;
      });
      await waitUntil(
        async () =>
          (await api('GET', `/api/v1/executions/${executionId}`)).json().data.state === 'running',
      );
      const cancelled = await api('POST', `/api/v1/workflow-runs/${queued.id}/cancel`);
      expect(cancelled.json().data.state).toBe('cancelled');
      expect((await api('GET', `/api/v1/executions/${executionId}`)).json().data.state).toBe(
        'cancelled',
      );
    });

    it('keeps script working directories inside the project', async () => {
      const { detail, nodes } = await runToEnd([
        {
          id: 'abs',
          type: 'script',
          script: {
            executable: process.execPath,
            args: ['-e', '1'],
            workingDirectory: fixture.outsidePath,
          },
        },
        {
          id: 'rel',
          type: 'script',
          script: { executable: process.execPath, args: ['-e', '1'], workingDirectory: '../' },
        },
        {
          id: 'link',
          type: 'script',
          script: {
            executable: process.execPath,
            args: ['-e', '1'],
            workingDirectory: 'linked-outside',
          },
        },
        {
          id: 'ok',
          type: 'script',
          script: { executable: process.execPath, args: ['-e', '1'], workingDirectory: 'sub' },
        },
      ]);
      expect(nodes.abs).toMatchObject({ state: 'failed', error: expect.stringMatching(/outside/) });
      expect(nodes.rel).toMatchObject({ state: 'failed', error: expect.stringMatching(/outside/) });
      expect(nodes.link?.state).toBe('failed');
      expect(nodes.ok?.state).toBe('succeeded');
      expect(detail.state).toBe('failed');
    });
  });
});
