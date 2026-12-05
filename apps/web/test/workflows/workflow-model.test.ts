import { describe, expect, it } from 'vitest';
import {
  WorkflowNodeRunStateSchema,
  WorkflowRunStateSchema,
  type RealtimeEnvelope,
  type WorkflowNodeRunDto,
  type WorkflowRunDetailDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import { statusTokens } from '../../src/design-system';
import {
  applyNodeEvent,
  applyRunEvent,
  conditionLabel,
  definitionToDrafts,
  describeWorkflowError,
  draftsToDefinition,
  groupIssues,
  isNodeActive,
  isRemoteIssue,
  isRunActive,
  issueTarget,
  newNodeDraft,
  nodeRows,
  nodeStateDisplay,
  nodeStateFromEvent,
  outputNote,
  parseArgs,
  parseDefinitionJson,
  removeNode,
  renameNode,
  runDurationMs,
  runStateDisplay,
  translateNodeError,
  translateNodeReason,
  triggerLabel,
  runStateFromEvent,
  validateDrafts,
  validateWorkflowForm,
  workflowCreateRequest,
  type NodeDraft,
} from '../../src/screens/workflows/workflow-model';

const draft = (over: Partial<NodeDraft> = {}): NodeDraft => ({
  ...newNodeDraft([]),
  id: 'build',
  actionId: 'a1',
  ...over,
});

describe('editor drafts <-> definition', () => {
  it('builds an action node request without empty properties', () => {
    expect(draftsToDefinition([draft()])).toEqual({
      nodes: [{ id: 'build', type: 'action', actionId: 'a1' }],
      edges: [],
    });
  });

  it('builds a script node: args per line, no shell, relative working directory', () => {
    const definition = draftsToDefinition([
      draft({
        id: 'pack',
        type: 'script',
        actionId: '',
        executable: ' node ',
        argsText: 'build.js\n--out\n${nodes.build.output}\n\n',
        workingDirectory: 'scripts',
      }),
    ]);
    expect(definition.nodes[0]).toEqual({
      id: 'pack',
      type: 'script',
      script: {
        executable: 'node',
        args: ['build.js', '--out', '${nodes.build.output}'],
        workingDirectory: 'scripts',
      },
    });
    expect(parseArgs('a\n\nb\n')).toEqual(['a', '', 'b']);
  });

  it('adds timeout, retry, condition and allowFailure when set', () => {
    const [node] = draftsToDefinition([
      draft({
        timeoutMs: '5000',
        maxAttempts: '3',
        retryDelayMs: '200',
        conditionKind: 'expression',
        expression: ' nodes.build.exitCode == 0 ',
        allowFailure: true,
      }),
    ]).nodes;
    expect(node).toMatchObject({
      timeoutMs: 5000,
      retry: { maxAttempts: 3, delayMs: 200 },
      condition: { expression: 'nodes.build.exitCode == 0' },
      allowFailure: true,
    });
    expect(draftsToDefinition([draft({ conditionKind: 'failure' })]).nodes[0]?.condition).toBe(
      'failure',
    );
    expect(draftsToDefinition([draft({ conditionKind: 'default' })]).nodes[0]).not.toHaveProperty(
      'condition',
    );
  });

  it('derives edges from "runs after" in node order', () => {
    const drafts = [
      draft({ id: 'a' }),
      draft({ id: 'b', dependsOn: ['a'] }),
      draft({ id: 'c', dependsOn: ['a', 'b'] }),
    ];
    expect(draftsToDefinition(drafts).edges).toEqual([
      { from: 'a', to: 'b' },
      { from: 'a', to: 'c' },
      { from: 'b', to: 'c' },
    ]);
  });

  it('round-trips a definition and keeps properties the editor does not edit', () => {
    const source = {
      nodes: [
        { id: 'a', type: 'action', actionId: 'x', env: { K: 'v' }, parallelGroup: 'g' },
        {
          id: 'b',
          type: 'script',
          script: { executable: 'ls', args: ['-la'], host: 'remote' },
          retry: { maxAttempts: 2 },
          condition: 'always',
          host: 'evil.example',
        },
      ],
      edges: [{ from: 'a', to: 'b' }],
    };
    const drafts = definitionToDrafts(source);
    expect(drafts[1]).toMatchObject({
      dependsOn: ['a'],
      conditionKind: 'always',
      maxAttempts: '2',
    });
    expect(draftsToDefinition(drafts)).toEqual(source);
  });

  it('renames a node everywhere it is referenced and removes edges with a node', () => {
    const drafts = [draft({ id: 'a' }), draft({ id: 'b', dependsOn: ['a'] })];
    const renamed = renameNode(drafts, 0, 'first');
    expect(renamed.map((item) => item.id)).toEqual(['first', 'b']);
    expect(renamed[1]?.dependsOn).toEqual(['first']);
    const removed = removeNode(renamed, 0);
    expect(removed).toHaveLength(1);
    expect(removed[0]?.dependsOn).toEqual([]);
  });

  it('numbers new nodes without reusing an id', () => {
    expect(newNodeDraft(['step-1', 'step-2']).id).toBe('step-3');
    expect(newNodeDraft(['step-2']).id).toBe('step-3');
  });
});

describe('local validation', () => {
  it('accepts a minimal valid node', () => {
    expect(validateDrafts([draft()])).toEqual([]);
  });

  it('flags a bad or duplicated id', () => {
    const issues = validateDrafts([
      draft({ id: 'ok' }),
      draft({ id: 'bad id!' }),
      draft({ id: 'ok' }),
    ]);
    expect(issues.map((issue) => [issue.index, issue.field])).toEqual([
      [1, 'id'],
      [2, 'id'],
    ]);
  });

  it('requires an action for action nodes and an executable for scripts', () => {
    const issues = validateDrafts([
      draft({ actionId: '' }),
      draft({ id: 's', type: 'script', actionId: '', executable: ' ' }),
    ]);
    expect(issues.map((issue) => issue.field)).toEqual(['actionId', 'executable']);
  });

  it('checks numeric ranges and retry consistency', () => {
    const fields = (over: Partial<NodeDraft>) => validateDrafts([draft(over)]).map((i) => i.field);
    expect(fields({ timeoutMs: '0' })).toEqual(['timeoutMs']);
    expect(fields({ timeoutMs: 'abc' })).toEqual(['timeoutMs']);
    expect(fields({ maxAttempts: '11' })).toEqual(['maxAttempts']);
    expect(fields({ maxAttempts: '2', retryDelayMs: '-1' })).toEqual(['retryDelayMs']);
    expect(fields({ retryDelayMs: '100' })).toEqual(['maxAttempts']);
    expect(fields({ timeoutMs: '1000', maxAttempts: '3', retryDelayMs: '0' })).toEqual([]);
  });

  it('requires an expression and rejects a node that runs after itself', () => {
    expect(validateDrafts([draft({ conditionKind: 'expression' })]).map((i) => i.field)).toEqual([
      'expression',
    ]);
    expect(validateDrafts([draft({ dependsOn: ['build'] })]).map((i) => i.field)).toEqual([
      'dependsOn',
    ]);
  });

  it('validates the workflow form and builds the create request', () => {
    expect(
      validateWorkflowForm({ name: ' ', description: '', projectId: null, isTemplate: false }).name,
    ).toBeDefined();
    const definition = draftsToDefinition([draft()]);
    expect(
      workflowCreateRequest(
        { name: ' ci ', description: ' d ', projectId: 'p1', isTemplate: true },
        definition,
      ),
    ).toEqual({ name: 'ci', description: 'd', projectId: 'p1', isTemplate: true, definition });
  });
});

describe('definition JSON', () => {
  it('parses a valid definition and defaults edges', () => {
    const parsed = parseDefinitionJson('{"nodes":[{"id":"a","type":"action"}]}');
    expect(parsed).toEqual({
      ok: true,
      definition: { nodes: [{ id: 'a', type: 'action' }], edges: [] },
    });
  });

  it('explains what is wrong', () => {
    const error = (source: string) => {
      const parsed = parseDefinitionJson(source);
      return parsed.ok ? null : parsed.error;
    };
    expect(error('{')).toMatch(/JSON không hợp lệ/);
    expect(error('[]')).toMatch(/object/);
    expect(error('{}')).toMatch(/nodes/);
    expect(error('{"nodes":[1]}')).toMatch(/nodes\[0\]/);
    expect(error('{"nodes":[],"edges":{}}')).toMatch(/edges/);
    expect(error('{"nodes":[],"edges":[1]}')).toMatch(/edges\[0\]/);
  });
});

describe('server issues', () => {
  it('finds the node or edge an issue path points to', () => {
    expect(issueTarget('nodes[1].host')).toEqual({ kind: 'node', index: 1, field: 'host' });
    expect(issueTarget('nodes[0]')).toEqual({ kind: 'node', index: 0, field: null });
    expect(issueTarget('edges[2]')).toEqual({ kind: 'edge', index: 2 });
    expect(issueTarget('nodes')).toEqual({ kind: 'definition' });
  });

  it('attaches issues to nodes; an edge issue lands on its target node', () => {
    const drafts = [draft({ id: 'a' }), draft({ id: 'b', dependsOn: ['a'] }), draft({ id: 'c' })];
    const grouped = groupIssues(
      [
        { path: 'nodes[2].script', message: 'missing' },
        { path: 'edges[0]', message: 'cycle' },
        { path: 'nodes[9].x', message: 'out of range' },
        { path: 'nodes', message: 'empty' },
      ],
      drafts,
    );
    expect(grouped.byNode.get(2)?.map((issue) => issue.message)).toEqual(['missing']);
    expect(grouped.byNode.get(1)?.map((issue) => issue.message)).toEqual(['cycle']);
    expect(grouped.general.map((issue) => issue.message)).toEqual(['out of range', 'empty']);
  });

  it('recognises remote-target rejections', () => {
    expect(isRemoteIssue({ path: 'nodes[1].host', message: 'unknown property' })).toBe(true);
    expect(
      isRemoteIssue({ path: 'nodes[0].script', message: 'Remote targets are not allowed' }),
    ).toBe(true);
    expect(isRemoteIssue({ path: 'edges[0]', message: 'cycle a -> b -> a' })).toBe(false);
  });

  it('maps WORKFLOW_INVALID with a remote notice and keeps the issues', () => {
    const failure = describeWorkflowError(
      new ApiClientError(422, 'VALIDATION_FAILED', 'invalid', {
        errorCode: 'WORKFLOW_INVALID',
        issues: [
          { path: 'nodes[1].host', message: 'remote targets are not supported' },
          { nope: 1 },
        ],
      }),
    );
    expect(failure.issues).toEqual([
      { path: 'nodes[1].host', message: 'remote targets are not supported' },
    ]);
    expect(failure.description).toMatch(/chỉ chạy trên máy này/);
  });

  it('maps a plain invalid definition, name conflicts and missing items', () => {
    const invalid = describeWorkflowError(
      new ApiClientError(422, 'VALIDATION_FAILED', 'invalid', {
        errorCode: 'WORKFLOW_INVALID',
        issues: [{ path: 'edges[0]', message: 'cycle' }],
      }),
    );
    expect(invalid.description).toMatch(/1 vấn đề/);
    expect(
      describeWorkflowError(
        new ApiClientError(409, 'CONFLICT', 'x', { errorCode: 'WORKFLOW_NAME_CONFLICT' }),
      ).title,
    ).toMatch(/Tên workflow đã tồn tại/);
    expect(
      describeWorkflowError(
        new ApiClientError(404, 'NOT_FOUND', 'x', { errorCode: 'WORKFLOW_NOT_FOUND' }),
      ).description,
    ).toMatch(/run đã chạy vẫn được giữ/);
    expect(describeWorkflowError(new Error('boom')).description).toContain('boom');
  });
});

describe('run and node states', () => {
  it('maps every state to an existing status token with a text label', () => {
    for (const state of WorkflowRunStateSchema.options) {
      const display = runStateDisplay(state);
      expect(
        (statusTokens.dark[display.kind] as Record<string, unknown>)[display.state],
      ).toBeDefined();
      expect(display.label).not.toBe('');
    }
    for (const state of WorkflowNodeRunStateSchema.options) {
      const display = nodeStateDisplay(state);
      expect(
        (statusTokens.light[display.kind] as Record<string, unknown>)[display.state],
      ).toBeDefined();
    }
    expect(nodeStateDisplay('skipped').label).toBe('Bỏ qua');
    expect(nodeStateDisplay('timed_out').label).toBe('Quá thời gian');
  });

  it('knows which states are still moving', () => {
    expect(isRunActive('queued')).toBe(true);
    expect(isRunActive('running')).toBe(true);
    expect(isRunActive('failed')).toBe(false);
    expect(isRunActive(undefined)).toBe(false);
    expect(isNodeActive('running')).toBe(true);
    expect(isNodeActive('succeeded')).toBe(false);
  });

  it('describes conditions in words', () => {
    expect(conditionLabel({})).toBe('khi phụ thuộc thành công');
    expect(conditionLabel({ condition: 'always' })).toBe('luôn chạy');
    expect(conditionLabel({ condition: 'failure' })).toBe('khi phụ thuộc thất bại');
    expect(conditionLabel({ condition: { expression: 'nodes.a.exitCode == 0' } })).toBe(
      'khi nodes.a.exitCode == 0',
    );
  });

  it('describes the output note', () => {
    expect(outputNote('')).toBe('Node chưa có output.');
    expect(outputNote('x'.repeat(65536))).toMatch(/đoạn cuối/);
    expect(outputNote('ok')).toMatch(/đầy đủ/);
  });
});

describe('run detail merging', () => {
  const detail: WorkflowRunDetailDto = {
    id: 'r1',
    workflowId: 'w1',
    workflowName: 'ci',
    projectId: null,
    trigger: 'manual',
    state: 'running',
    error: null,
    queuedAt: 1,
    startedAt: 2,
    endedAt: null,
    definition: {
      nodes: [
        { id: 'a', type: 'action', actionId: 'x', name: 'Build' },
        { id: 'b', type: 'script', script: { executable: 'ls' }, condition: 'always' },
      ],
      edges: [{ from: 'a', to: 'b' }],
    },
    nodes: [
      {
        runId: 'r1',
        nodeId: 'a',
        state: 'running',
        attempts: 1,
        exitCode: null,
        executionId: 'e1',
        output: '',
        error: null,
        reason: null,
        startedAt: 2,
        endedAt: null,
      },
    ],
  };
  const event = (type: string, data: unknown): RealtimeEnvelope => ({
    v: 1,
    seq: 1,
    ts: 1,
    topic: 'workflow-run:r1',
    type,
    data,
  });

  it('pairs definition nodes with their runs, in definition order', () => {
    const rows = nodeRows(detail);
    expect(rows.map((row) => [row.id, row.name, row.run?.state])).toEqual([
      ['a', 'Build', 'running'],
      ['b', 'b', undefined],
    ]);
    expect(rows[1]).toMatchObject({ dependsOn: ['a'], condition: 'luôn chạy' });
  });

  it('applies node events by node id (replace or add)', () => {
    const node = nodeStateFromEvent(
      event('workflow.node.state', {
        runId: 'r1',
        node: { ...detail.nodes[0], state: 'succeeded', exitCode: 0 },
      }),
    );
    expect(node?.state).toBe('succeeded');
    const updated = applyNodeEvent(detail, node as never);
    expect(updated.nodes).toHaveLength(1);
    expect(updated.nodes[0]?.exitCode).toBe(0);
    const added = applyNodeEvent(updated, { ...(node as WorkflowNodeRunDto), nodeId: 'b' });
    expect(added.nodes.map((item) => item.nodeId)).toEqual(['a', 'b']);
  });

  it('applies run events without touching definition or nodes', () => {
    const run = runStateFromEvent(
      event('workflow.run.state', { run: { ...detail, state: 'failed', endedAt: 9 } }),
    );
    const merged = applyRunEvent(detail, run as never);
    expect(merged.state).toBe('failed');
    expect(merged.endedAt).toBe(9);
    expect(merged.nodes).toHaveLength(1);
  });

  it('ignores unrelated or malformed events', () => {
    expect(runStateFromEvent(event('workflow.node.state', {}))).toBeNull();
    expect(runStateFromEvent(event('workflow.run.state', { run: {} }))).toBeNull();
    expect(nodeStateFromEvent(event('workflow.run.state', {}))).toBeNull();
    expect(nodeStateFromEvent(event('workflow.node.state', { node: {} }))).toBeNull();
  });
});

describe('engine reasons are shown in Vietnamese', () => {
  it('translates the engine skip reason codes and labels unknown ones', () => {
    const reason = (reasonCode: string, reasonParams?: Record<string, string | number>) =>
      translateNodeReason({ reason: 'x', reasonCode, reasonParams } as never);
    expect(reason('condition_false')).toBe('điều kiện không thỏa');
    expect(reason('dependency_not_succeeded')).toBe('có phụ thuộc không thành công');
    expect(reason('no_dependency_failed')).toBe('không có phụ thuộc nào thất bại');
    expect(reason('run_cancelled')).toBe('run đã bị hủy');
    expect(reason('condition_error', { detail: 'bad token' })).toBe(
      'không đánh giá được điều kiện: bad token',
    );
    expect(translateNodeReason({ reason: 'brand new' })).toContain('brand new');
    expect(translateNodeReason({ reason: null })).toBe('không rõ lý do');
  });

  it('translates the engine node error codes but not script stderr', () => {
    const error = (errorCode: string, errorParams?: Record<string, string | number>) =>
      translateNodeError({ error: 'x', errorCode, errorParams } as never);
    expect(error('script_timed_out')).toBe('Script quá thời gian.');
    expect(error('script_failed')).toBe('Script thất bại.');
    expect(error('script_start_failed', { detail: 'ENOENT' })).toBe(
      'Không khởi động được script: ENOENT',
    );
    expect(translateNodeError({ error: 'npm ERR! missing script' })).toBe(
      'npm ERR! missing script',
    );
  });

  it('labels the trigger and runs the duration clock only while active', () => {
    expect(triggerLabel('manual')).toBe('thủ công');
    expect(triggerLabel('schedule')).toBe('schedule');
    expect(runDurationMs({ state: 'running', startedAt: 100, endedAt: null }, 600)).toBe(500);
    expect(runDurationMs({ state: 'failed', startedAt: 100, endedAt: null }, 600)).toBeNull();
    expect(runDurationMs({ state: 'succeeded', startedAt: 100, endedAt: 400 }, 600)).toBe(300);
    expect(runDurationMs({ state: 'queued', startedAt: null, endedAt: null }, 600)).toBeNull();
  });
});
