import { describe, expect, it } from 'vitest';
import {
  parseCondition,
  validateWorkflowGraph,
  WorkflowEngine,
  WorkflowValidationError,
  type EngineTimers,
  type NodeExecutionContext,
  type NodeOutcome,
  type NodeRequest,
  type NodeResult,
  type WorkflowGraph,
  type WorkflowNode,
} from '../../src/workflows';

/** Timers that only fire when the test advances them. */
class ManualTimers implements EngineTimers {
  private now = 0;
  private readonly pending = new Map<number, { at: number; callback: () => void }>();
  private nextId = 1;

  after(ms: number, callback: () => void): () => void {
    const id = this.nextId++;
    this.pending.set(id, { at: this.now + ms, callback });
    return () => {
      this.pending.delete(id);
    };
  }

  advance(ms: number): void {
    this.now += ms;
    for (const [id, timer] of [...this.pending]) {
      if (timer.at <= this.now) {
        this.pending.delete(id);
        timer.callback();
      }
    }
  }

  get count(): number {
    return this.pending.size;
  }
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
async function settleMicrotasks(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await tick();
}

const ok = (output = '', exitCode = 0): NodeOutcome => ({ status: 'succeeded', exitCode, output });
const fail = (exitCode = 1, output = ''): NodeOutcome => ({ status: 'failed', exitCode, output });

const action = (id: string, extra: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id,
  type: 'action',
  actionId: `act-${id}`,
  ...extra,
});
const script = (
  id: string,
  args: string[] = [],
  extra: Partial<WorkflowNode> = {},
): WorkflowNode => ({
  id,
  type: 'script',
  script: { executable: 'tool', args },
  ...extra,
});
const edges = (...pairs: [string, string][]) => pairs.map(([from, to]) => ({ from, to }));

type Handler = (request: NodeRequest, context: NodeExecutionContext) => Promise<NodeOutcome>;

function executorOf(handlers: Record<string, Handler | NodeOutcome>, log: NodeRequest[] = []) {
  return async (request: NodeRequest, context: NodeExecutionContext): Promise<NodeOutcome> => {
    log.push(request);
    const handler = handlers[request.nodeId] ?? ok();
    return typeof handler === 'function' ? handler(request, context) : handler;
  };
}

/** A node whose completion the test controls. */
function gate() {
  let release!: (outcome: NodeOutcome) => void;
  const promise = new Promise<NodeOutcome>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

const abortable: Handler = (_request, { signal }) =>
  new Promise<NodeOutcome>((resolve) => {
    const finish = () => resolve({ status: 'cancelled', exitCode: null, output: '' });
    if (signal.aborted) finish();
    else signal.addEventListener('abort', finish, { once: true });
  });

describe('WorkflowEngine', () => {
  it('runs a sequential chain in dependency order', async () => {
    const order: string[] = [];
    const graph: WorkflowGraph = {
      nodes: [action('c'), action('a'), action('b')],
      edges: edges(['a', 'b'], ['b', 'c']),
    };
    const result = await new WorkflowEngine().run(graph, async (request) => {
      order.push(request.nodeId);
      return ok();
    });
    expect(order).toEqual(['a', 'b', 'c']);
    expect(result.status).toBe('succeeded');
    expect(Object.values(result.nodes).map((node) => node.status)).toEqual([
      'succeeded',
      'succeeded',
      'succeeded',
    ]);
  });

  it('runs independent branches in parallel and joins them', async () => {
    const b = gate();
    const c = gate();
    const started: string[] = [];
    const graph: WorkflowGraph = {
      nodes: [action('a'), action('b'), action('c'), action('d')],
      edges: edges(['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']),
    };
    const run = new WorkflowEngine().run(graph, async (request) => {
      started.push(request.nodeId);
      if (request.nodeId === 'b') return b.promise;
      if (request.nodeId === 'c') return c.promise;
      return ok();
    });
    await settleMicrotasks();
    expect(started).toEqual(['a', 'b', 'c']);
    b.release(ok());
    await settleMicrotasks();
    expect(started).not.toContain('d');
    c.release(ok());
    const result = await run;
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    expect(result.status).toBe('succeeded');
  });

  it('honours the concurrency limit', async () => {
    let active = 0;
    let peak = 0;
    const graph: WorkflowGraph = {
      nodes: [action('a'), action('b'), action('c'), action('d')],
      edges: [],
    };
    await new WorkflowEngine({ maxConcurrency: 2 }).run(graph, async () => {
      active += 1;
      peak = Math.max(peak, active);
      await tick();
      active -= 1;
      return ok();
    });
    expect(peak).toBe(2);
  });

  describe('conditions', () => {
    it('skips dependants of a failed node and runs failure/always handlers', async () => {
      const graph: WorkflowGraph = {
        nodes: [
          action('build'),
          action('deploy'),
          action('notify', { condition: 'failure' }),
          action('cleanup', { condition: 'always' }),
        ],
        edges: edges(['build', 'deploy'], ['build', 'notify'], ['build', 'cleanup']),
      };
      const result = await new WorkflowEngine().run(graph, executorOf({ build: fail(2) }));
      expect(result.nodes.build?.status).toBe('failed');
      expect(result.nodes.deploy).toMatchObject({
        status: 'skipped',
        reason: 'a dependency did not succeed',
      });
      expect(result.nodes.notify?.status).toBe('succeeded');
      expect(result.nodes.cleanup?.status).toBe('succeeded');
      expect(result.status).toBe('failed');
    });

    it('skips a failure handler when nothing failed', async () => {
      const graph: WorkflowGraph = {
        nodes: [action('a'), action('handler', { condition: 'failure' })],
        edges: edges(['a', 'handler']),
      };
      const result = await new WorkflowEngine().run(graph, executorOf({}));
      expect(result.nodes.handler).toMatchObject({
        status: 'skipped',
        reason: 'no dependency failed',
      });
      expect(result.status).toBe('succeeded');
    });

    it('evaluates expressions on exit code, status and output', async () => {
      const graph: WorkflowGraph = {
        nodes: [
          action('check', { allowFailure: true }),
          action('on-two', { condition: { expression: 'nodes.check.exitCode == 2' } }),
          action('on-zero', { condition: { expression: 'nodes.check.exitCode == 0' } }),
          action('on-text', {
            condition: {
              expression:
                "nodes.check.output contains 'needs-fix' && nodes.check.status != 'succeeded'",
            },
          }),
        ],
        edges: edges(['check', 'on-two'], ['check', 'on-zero'], ['check', 'on-text']),
      };
      const result = await new WorkflowEngine().run(
        graph,
        executorOf({ check: fail(2, 'needs-fix: lint\n') }),
      );
      expect(result.nodes['on-two']?.status).toBe('succeeded');
      expect(result.nodes['on-zero']).toMatchObject({
        status: 'skipped',
        reason: 'condition is false',
      });
      expect(result.nodes['on-text']?.status).toBe('succeeded');
      expect(result.status).toBe('succeeded');
    });

    it('parses grouping, negation and rejects arbitrary code', () => {
      expect(() =>
        parseCondition('!(nodes.a.exitCode == 0 || nodes.b.exitCode >= 3)'),
      ).not.toThrow();
      expect(() => parseCondition('process.exit(1)')).toThrow(/Unknown word|Unexpected/);
      expect(() => parseCondition('nodes.a.exitCode ==')).toThrow();
      expect(() => parseCondition('nodes.a.foo == 1')).toThrow(/not a node reference/);
      expect(() => parseCondition('1 == 1; rm -rf')).toThrow();
    });
  });

  describe('retry', () => {
    it('retries until a node succeeds and reports the attempts', async () => {
      let calls = 0;
      const graph: WorkflowGraph = {
        nodes: [action('flaky', { retry: { maxAttempts: 3 } }), action('next')],
        edges: edges(['flaky', 'next']),
      };
      const attempts: number[] = [];
      const result = await new WorkflowEngine().run(graph, async (request) => {
        if (request.nodeId === 'flaky') {
          calls += 1;
          attempts.push(request.attempt);
          return calls < 3 ? fail(1) : ok('fine');
        }
        return ok();
      });
      expect(attempts).toEqual([1, 2, 3]);
      expect(result.nodes.flaky).toMatchObject({
        status: 'succeeded',
        attempts: 3,
        output: 'fine',
      });
      expect(result.nodes.next?.status).toBe('succeeded');
    });

    it('fails after the last attempt and waits the configured delay between attempts', async () => {
      const timers = new ManualTimers();
      let calls = 0;
      const graph: WorkflowGraph = {
        nodes: [action('flaky', { retry: { maxAttempts: 2, delayMs: 500 } })],
        edges: [],
      };
      const run = new WorkflowEngine({ timers }).run(graph, async () => {
        calls += 1;
        return fail(9);
      });
      await settleMicrotasks();
      expect(calls).toBe(1);
      timers.advance(499);
      await settleMicrotasks();
      expect(calls).toBe(1);
      timers.advance(1);
      const result = await run;
      expect(calls).toBe(2);
      expect(result.nodes.flaky).toMatchObject({ status: 'failed', attempts: 2, exitCode: 9 });
      expect(result.status).toBe('failed');
    });

    it('does not retry a cancelled node and cancelling during the delay stops the node', async () => {
      const timers = new ManualTimers();
      const controller = new AbortController();
      let calls = 0;
      const run = new WorkflowEngine({ timers }).run(
        { nodes: [action('flaky', { retry: { maxAttempts: 5, delayMs: 1000 } })], edges: [] },
        async () => {
          calls += 1;
          return fail();
        },
        { signal: controller.signal },
      );
      await settleMicrotasks();
      controller.abort();
      const result = await run;
      expect(calls).toBe(1);
      expect(result.status).toBe('cancelled');
      expect(result.nodes.flaky?.status).toBe('cancelled');
    });
  });

  describe('timeout', () => {
    it('aborts the node, reports timed_out and skips its dependants', async () => {
      const timers = new ManualTimers();
      const graph: WorkflowGraph = {
        nodes: [action('slow', { timeoutMs: 1000 }), action('after')],
        edges: edges(['slow', 'after']),
      };
      const run = new WorkflowEngine({ timers }).run(graph, executorOf({ slow: abortable }));
      await settleMicrotasks();
      timers.advance(1000);
      const result = await run;
      expect(result.nodes.slow?.status).toBe('timed_out');
      expect(result.nodes.after?.status).toBe('skipped');
      expect(result.status).toBe('failed');
      expect(timers.count).toBe(0);
    });

    it('cancels the timer of a node that finishes in time and can retry after a timeout', async () => {
      const timers = new ManualTimers();
      let calls = 0;
      const graph: WorkflowGraph = {
        nodes: [action('maybe', { timeoutMs: 100, retry: { maxAttempts: 2 } })],
        edges: [],
      };
      const run = new WorkflowEngine({ timers }).run(graph, async (request, context) => {
        calls += 1;
        if (request.attempt === 1) return abortable(request, context);
        return ok('second time');
      });
      await settleMicrotasks();
      timers.advance(100);
      const result = await run;
      expect(calls).toBe(2);
      expect(result.nodes.maybe).toMatchObject({ status: 'succeeded', attempts: 2 });
      expect(timers.count).toBe(0);
    });
  });

  describe('cancellation', () => {
    it('cancels running nodes and skips everything not started', async () => {
      const controller = new AbortController();
      const graph: WorkflowGraph = {
        nodes: [action('a'), action('long'), action('later'), action('after-a')],
        edges: edges(['a', 'after-a'], ['long', 'later']),
      };
      const updates: NodeResult[] = [];
      const run = new WorkflowEngine({ maxConcurrency: 2 }).run(
        graph,
        executorOf({ a: ok(), long: abortable, 'after-a': abortable }),
        { signal: controller.signal, onNodeUpdate: (result) => updates.push(result) },
      );
      await settleMicrotasks();
      controller.abort();
      const result = await run;
      expect(result.status).toBe('cancelled');
      expect(result.nodes.a?.status).toBe('succeeded');
      expect(result.nodes.long?.status).toBe('cancelled');
      expect(result.nodes['after-a']?.status).toBe('cancelled');
      expect(result.nodes.later).toMatchObject({ status: 'skipped', reason: 'run cancelled' });
      expect(updates.some((update) => update.status === 'running')).toBe(true);
    });

    it('skips every node when the signal is already aborted', async () => {
      const controller = new AbortController();
      controller.abort();
      const log: NodeRequest[] = [];
      const result = await new WorkflowEngine().run(
        { nodes: [action('a'), action('b')], edges: edges(['a', 'b']) },
        executorOf({}, log),
        { signal: controller.signal },
      );
      expect(log).toHaveLength(0);
      expect(result.status).toBe('cancelled');
      expect(Object.values(result.nodes).every((node) => node.status === 'skipped')).toBe(true);
    });
  });

  describe('output passing', () => {
    it('hands output, exit code and status to dependants as plain arguments and env values', async () => {
      const hostile = 'v1; rm -rf / `whoami` $(id) "quoted" \'single\'';
      const log: NodeRequest[] = [];
      const graph: WorkflowGraph = {
        nodes: [
          script('produce'),
          script(
            'consume',
            ['--value', '${nodes.produce.output}', 'code=${nodes.produce.exitCode}'],
            {
              env: { PREV: '${nodes.produce.output}', STATUS: '${nodes.produce.status}' },
            },
          ),
        ],
        edges: edges(['produce', 'consume']),
      };
      const result = await new WorkflowEngine().run(
        graph,
        executorOf({ produce: ok(`${hostile}\n`, 0) }, log),
      );
      expect(result.status).toBe('succeeded');
      const consume = log.find((request) => request.nodeId === 'consume');
      // Exactly one argument per template, content untouched: never split, never shell-parsed.
      expect(consume?.script?.args).toEqual(['--value', hostile, 'code=0']);
      expect(consume?.env).toEqual({ PREV: hostile, STATUS: 'succeeded' });
      expect(consume?.script?.executable).toBe('tool');
    });

    it('keeps the tail of very long output and leaves foreign ${...} text alone', async () => {
      const log: NodeRequest[] = [];
      const graph: WorkflowGraph = {
        nodes: [script('a'), script('b', ['${nodes.a.output}', '${HOME}'])],
        edges: edges(['a', 'b']),
      };
      await new WorkflowEngine({ maxPassedOutputChars: 5 }).run(
        graph,
        executorOf({ a: ok('0123456789') }, log),
      );
      expect(log.find((request) => request.nodeId === 'b')?.script?.args).toEqual([
        '56789',
        '${HOME}',
      ]);
    });

    it('resolves references to indirect ancestors', async () => {
      const log: NodeRequest[] = [];
      const graph: WorkflowGraph = {
        nodes: [script('a'), script('b'), script('c', ['${nodes.a.output}'])],
        edges: edges(['a', 'b'], ['b', 'c']),
      };
      await new WorkflowEngine().run(graph, executorOf({ a: ok('root') }, log));
      expect(log.find((request) => request.nodeId === 'c')?.script?.args).toEqual(['root']);
    });
  });

  describe('results and run status', () => {
    it('does not fail the run for an allowed failure and records execution ids', async () => {
      const graph: WorkflowGraph = {
        nodes: [action('optional', { allowFailure: true }), action('main')],
        edges: [],
      };
      const result = await new WorkflowEngine().run(graph, async (request, context) => {
        context.setExecutionId(`exec-${request.nodeId}`);
        return request.nodeId === 'optional' ? fail() : ok();
      });
      expect(result.nodes.optional).toMatchObject({
        status: 'failed',
        executionId: 'exec-optional',
      });
      expect(result.status).toBe('succeeded');
    });

    it('turns a throwing executor into a failed node', async () => {
      const result = await new WorkflowEngine().run(
        { nodes: [action('boom')], edges: [] },
        async () => {
          throw new Error('cannot start');
        },
      );
      expect(result.nodes.boom).toMatchObject({ status: 'failed', error: 'cannot start' });
    });

    it('uses the injected clock', async () => {
      let now = 1000;
      const result = await new WorkflowEngine({ clock: () => (now += 10) }).run(
        { nodes: [action('a')], edges: [] },
        executorOf({}),
      );
      expect(result.startedAt).toBe(1010);
      expect(result.nodes.a?.startedAt).toBeGreaterThan(1010);
      expect(result.endedAt).toBeGreaterThan(result.nodes.a?.endedAt ?? Infinity);
    });
  });

  it('refuses to run an invalid graph', async () => {
    await expect(
      new WorkflowEngine().run({ nodes: [], edges: [] }, executorOf({})),
    ).rejects.toBeInstanceOf(WorkflowValidationError);
  });
});

describe('validateWorkflowGraph', () => {
  const issuesOf = (input: unknown): string => {
    try {
      validateWorkflowGraph(input);
    } catch (error) {
      if (error instanceof WorkflowValidationError) return error.message;
      throw error;
    }
    return '';
  };

  it('accepts a valid graph and returns a normalised copy', () => {
    const input = {
      nodes: [
        { id: 'a', type: 'action', actionId: 'x', retry: { maxAttempts: 2 } },
        { id: 'b', type: 'script', script: { executable: 'node', args: ['-v'] } },
      ],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'a', to: 'b' },
      ],
    };
    const graph = validateWorkflowGraph(input);
    expect(graph.edges).toEqual([{ from: 'a', to: 'b' }]);
    expect(graph).not.toBe(input);
  });

  it.each([
    ['url', { url: 'https://example.com/run' }],
    ['host', { host: 'build-server' }],
    ['ssh', { ssh: 'user@server' }],
    ['remote', { remote: true }],
  ])('rejects the remote target property "%s" on a node', (key, extra) => {
    const message = issuesOf({
      nodes: [{ id: 'a', type: 'script', script: { executable: 'ls' }, ...extra }],
      edges: [],
    });
    expect(message).toMatch(/Remote execution targets are not supported/);
    expect(message).toContain(key);
  });

  it('rejects remote properties inside a script and at graph level', () => {
    expect(
      issuesOf({
        nodes: [{ id: 'a', type: 'script', script: { executable: 'ls', host: 'x' } }],
        edges: [],
      }),
    ).toMatch(/Remote execution targets/);
    expect(
      issuesOf({ nodes: [{ id: 'a', type: 'action', actionId: 'x' }], edges: [], target: 'prod' }),
    ).toMatch(/Remote execution targets/);
  });

  it('rejects cycles and self dependencies', () => {
    const nodes = [action('a'), action('b'), action('c')];
    expect(issuesOf({ nodes, edges: edges(['a', 'b'], ['b', 'c'], ['c', 'a']) })).toMatch(/cycle/);
    expect(issuesOf({ nodes, edges: edges(['a', 'a']) })).toMatch(/itself/);
  });

  it('rejects unknown nodes in edges, duplicate ids and unknown properties', () => {
    expect(issuesOf({ nodes: [action('a')], edges: edges(['a', 'ghost']) })).toMatch(
      /Unknown node "ghost"/,
    );
    expect(issuesOf({ nodes: [action('a'), action('a')], edges: [] })).toMatch(/Duplicate node id/);
    expect(issuesOf({ nodes: [{ ...action('a'), shell: 'bash' }], edges: [] })).toMatch(
      /Unknown property "shell"/,
    );
  });

  it('requires an action id or a script matching the node type', () => {
    expect(issuesOf({ nodes: [{ id: 'a', type: 'action' }], edges: [] })).toMatch(/actionId/);
    expect(issuesOf({ nodes: [{ id: 'a', type: 'script' }], edges: [] })).toMatch(/script/);
    expect(
      issuesOf({
        nodes: [{ id: 'a', type: 'action', actionId: 'x', script: { executable: 'ls' } }],
        edges: [],
      }),
    ).toMatch(/cannot have a script/);
  });

  it('checks references: unknown node, not an ancestor, malformed, bad expression', () => {
    expect(issuesOf({ nodes: [script('a', ['${nodes.ghost.output}'])], edges: [] })).toMatch(
      /unknown node "ghost"/,
    );
    expect(
      issuesOf({ nodes: [script('a'), script('b', ['${nodes.a.output}'])], edges: [] }),
    ).toMatch(/must refer to a node that runs before/);
    expect(
      issuesOf({
        nodes: [script('a'), script('b', ['${nodes.a.outptu}'])],
        edges: edges(['a', 'b']),
      }),
    ).toMatch(/Malformed node reference/);
    expect(
      issuesOf({
        nodes: [action('a'), action('b', { condition: { expression: 'nodes.a.exitCode ==' } })],
        edges: edges(['a', 'b']),
      }),
    ).toMatch(/condition/);
    expect(
      issuesOf({
        nodes: [action('a'), action('b', { condition: { expression: 'nodes.a.exitCode == 0' } })],
        edges: [],
      }),
    ).toMatch(/must refer to a node that runs before/);
  });

  it('rejects parallel groups whose members depend on each other', () => {
    expect(
      issuesOf({
        nodes: [action('a', { parallelGroup: 'g' }), action('b', { parallelGroup: 'g' })],
        edges: edges(['a', 'b']),
      }),
    ).toMatch(/Parallel group "g"/);
  });

  it('validates numeric policies and env names', () => {
    expect(issuesOf({ nodes: [action('a', { timeoutMs: 0 })], edges: [] })).toMatch(/timeoutMs/);
    expect(issuesOf({ nodes: [action('a', { retry: { maxAttempts: 99 } })], edges: [] })).toMatch(
      /maxAttempts/,
    );
    expect(issuesOf({ nodes: [action('a', { env: { 'BAD-NAME': 'x' } })], edges: [] })).toMatch(
      /env/,
    );
    expect(
      issuesOf({ nodes: [{ id: 'bad id', type: 'action', actionId: 'x' }], edges: [] }),
    ).toMatch(/Must match/);
  });
});
