import type { Page, Route, WebSocketRoute } from '@playwright/test';
import type {
  WorkflowDefinitionDto,
  WorkflowDto,
  WorkflowNodeRunDto,
  WorkflowNodeRunStateDto,
  WorkflowRunDetailDto,
  WorkflowRunDto,
  WorkflowRunStateDto,
  WorkspaceDependencyDto,
  WorkspaceDto,
  WorkspaceGraphDto,
  WorkspaceMemberDto,
  WorkspaceMemberStateDto,
  WorkspaceReadinessDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
  WorkspaceRunSummaryDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import { MockApi, mockProject, type MockProject } from './support';

// ---------------------------------------------------------------------------
// Mocked workspaces + workflows API (docs/17-workspaces-workflows-contract.md). It mirrors the
// rules the UI depends on: 422 WORKSPACE_GRAPH_INVALID with the cycle chain, 409 BUSY / NOT_READY /
// conflicts, env override values that are never echoed, 202 for start/stop/run, remote-target
// rejection in workflow definitions, node output that is only served by its own endpoint.
// Realtime is opt-in: `installRealtime` serves `/ws` and `publish` pushes envelopes to it.
// ---------------------------------------------------------------------------

/** Counts like the server's run summary (`docs/design/15`, "Run summary"). */
function summarize(members: WorkspaceRunMemberDto[]): WorkspaceRunSummaryDto {
  const count = (...states: string[]) => members.filter((m) => states.includes(m.state)).length;
  return {
    total: members.length,
    waiting: count('pending', 'queued', 'retrying'),
    active: count('starting', 'running', 'stopping'),
    succeeded: count('succeeded'),
    failed: count('failed'),
    tolerated: members.filter((m) => m.tolerated).length,
    blocked: count('blocked'),
    skipped: count('skipped'),
    stopped: count('stopped'),
  };
}

export const SECRET_OVERRIDE_VALUE = 'hunter2-never-shown';

type MockWorkspaceMember = WorkspaceMemberDto & { envOverrides: Record<string, string> };

type MockWorkspace = {
  dto: WorkspaceDto;
  members: MockWorkspaceMember[];
  dependencies: WorkspaceDependencyDto[];
  runs: WorkspaceRunDto[];
  /** Live state per member, as `GET /status` reports it. */
  live: Map<string, 'idle' | 'starting' | 'running'>;
  executions: Map<string, string>;
  /** Last execution state per member (`lastState` of the live status). */
  lastStates: Map<string, string>;
};

export const services = {
  db: mockProject({
    id: 'p-db',
    name: 'db-service',
    actions: [{ id: 'a-db-run', category: 'run', name: 'Run' }],
  }),
  cache: mockProject({
    id: 'p-cache',
    name: 'cache-service',
    actions: [{ id: 'a-cache-run', category: 'run', name: 'Run' }],
  }),
  api: mockProject({
    id: 'p-api',
    name: 'api-service',
    actions: [
      { id: 'a-api-run', category: 'run', name: 'Run' },
      { id: 'a-api-build', category: 'build', name: 'Build' },
    ],
  }),
  worker: mockProject({
    id: 'p-worker',
    name: 'worker-service',
    actions: [{ id: 'a-worker-run', category: 'run', name: 'Run' }],
  }),
  web: mockProject({
    id: 'p-web',
    name: 'web-frontend',
    actions: [{ id: 'a-web-run', category: 'run', name: 'Run' }],
  }),
} satisfies Record<string, MockProject>;

export const allServices = Object.values(services);

/** Labels the UI shows for the five diamond members. */
export const memberLabels = {
  db: 'db-service · Run',
  cache: 'cache-service · Run',
  api: 'api-service · Run',
  worker: 'worker-service · Run',
  web: 'web-frontend · Run',
} as const;

export type ServiceKey = keyof typeof memberLabels;

function member(
  workspaceId: string,
  key: ServiceKey,
  overrides: Partial<MockWorkspaceMember> = {},
): MockWorkspaceMember {
  const project = services[key];
  return {
    id: `m-${key}`,
    workspaceId,
    projectId: project.id,
    actionId: project.actions[0]?.id ?? null,
    role: 'service',
    readiness: 'running',
    envOverrideKeys: [],
    label: null,
    timeoutMs: null,
    retry: null,
    onError: 'fail',
    enabled: true,
    position: null,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    envOverrides: {},
    ...overrides,
  };
}

const edge = (workspaceId: string, from: ServiceKey, on: ServiceKey): WorkspaceDependencyDto => ({
  workspaceId,
  memberId: `m-${from}`,
  dependsOnMemberId: `m-${on}`,
  condition: 'on_ready',
});

export type WorkflowFixture = WorkflowDto;

export function makeWorkflow(
  overrides: Partial<WorkflowDto> & { id: string; name: string },
): WorkflowDto {
  return {
    description: '',
    projectId: null,
    isTemplate: false,
    definition: {
      nodes: [{ id: 'build', type: 'action', actionId: 'a-alpha-build', name: 'Build' }],
      edges: [],
    },
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

type MockWorkflowRun = {
  run: WorkflowRunDto;
  definition: WorkflowDefinitionDto;
  nodes: WorkflowNodeRunDto[];
};

type Envelope = {
  v: 1;
  seq: number;
  ts: number;
  topic: string;
  type: string;
  data: unknown;
};

const REMOTE_KEYS = ['url', 'host', 'ssh', 'server', 'target', 'remote'];

export class WorkspacesWorkflowsApi extends MockApi {
  workspaces = new Map<string, MockWorkspace>();
  workflows: WorkflowDto[] = [];
  workflowRuns = new Map<string, MockWorkflowRun>();
  nodeOutputs = new Map<string, string>();

  latencyMs = 0;
  override listFailures = 0;
  statusFailures = 0;
  /** Next start answers the server-side busy error. */
  startBusy = false;

  private idCounter = 0;
  private seqs = new Map<string, number>();
  private sockets: Array<{ ws: WebSocketRoute; topics: Set<string> }> = [];

  constructor(projects: MockProject[] = allServices) {
    super(structuredClone(projects));
  }

  // --- Seeding ------------------------------------------------------------------------

  seedWorkspace(
    id: string,
    name: string,
    members: MockWorkspaceMember[],
    dependencies: WorkspaceDependencyDto[],
    description = '',
  ): MockWorkspace {
    const workspace: MockWorkspace = {
      dto: {
        id,
        name,
        description,
        sharedEnvProfileId: null,
        maxConcurrency: null,
        failurePolicy: 'continue',
        graphRevision: 1,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
      members: structuredClone(members),
      dependencies: structuredClone(dependencies),
      runs: [],
      live: new Map(),
      executions: new Map(),
      lastStates: new Map(),
    };
    for (const item of workspace.members) workspace.live.set(item.id, 'idle');
    this.workspaces.set(id, workspace);
    return workspace;
  }

  /** db + cache -> api, worker (on db) -> web (on api and worker): chains and a diamond. */
  seedDiamond(id = 'ws-full', name = 'fullstack') {
    return this.seedWorkspace(
      id,
      name,
      [
        member(id, 'db', { sortOrder: 0 }),
        member(id, 'cache', { sortOrder: 1 }),
        member(id, 'api', { sortOrder: 2, envOverrideKeys: ['DB_URL'] }),
        member(id, 'worker', { sortOrder: 3 }),
        member(id, 'web', { sortOrder: 4 }),
      ].map((item) =>
        item.id === 'm-api' ? { ...item, envOverrides: { DB_URL: SECRET_OVERRIDE_VALUE } } : item,
      ),
      [
        edge(id, 'api', 'db'),
        edge(id, 'worker', 'db'),
        edge(id, 'web', 'api'),
        edge(id, 'web', 'worker'),
      ],
      'Toàn bộ stack dev: db, cache, api, worker và web.',
    );
  }

  seedWorkflow(...workflows: WorkflowDto[]) {
    this.workflows.push(...structuredClone(workflows));
  }

  seedWorkflowRun(
    run: Partial<WorkflowRunDto> & { id: string },
    definition: WorkflowDefinitionDto,
    nodes: Array<Partial<WorkflowNodeRunDto> & { nodeId: string }>,
  ): MockWorkflowRun {
    const full: WorkflowRunDto = {
      workflowId: 'wf-ci',
      workflowName: 'ci',
      projectId: null,
      trigger: 'manual',
      state: 'running',
      error: null,
      queuedAt: 1_700_000_000_000,
      startedAt: 1_700_000_000_500,
      endedAt: null,
      ...run,
    };
    const record: MockWorkflowRun = {
      run: full,
      definition: structuredClone(definition),
      nodes: nodes.map((node) => ({
        runId: full.id,
        state: 'pending',
        attempts: 0,
        exitCode: null,
        executionId: null,
        output: '',
        error: null,
        reason: null,
        startedAt: null,
        endedAt: null,
        ...node,
      })),
    };
    this.workflowRuns.set(full.id, record);
    return record;
  }

  // --- Realtime -----------------------------------------------------------------------

  attachSocket(ws: WebSocketRoute) {
    const entry = { ws, topics: new Set<string>() };
    this.sockets.push(entry);
    ws.send(
      JSON.stringify({
        v: 1,
        seq: 1,
        ts: Date.now(),
        topic: 'system',
        type: 'server.hello',
        data: { bootId: 'boot-e2e' },
      }),
    );
    ws.onMessage((raw) => {
      let message: { type?: string; topic?: string };
      try {
        message = JSON.parse(String(raw)) as { type?: string; topic?: string };
      } catch {
        return;
      }
      if (message.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
      if ((message.type === 'subscribe' || message.type === 'resume') && message.topic) {
        entry.topics.add(message.topic);
      }
      if (message.type === 'unsubscribe' && message.topic) entry.topics.delete(message.topic);
    });
    ws.onClose(() => {
      this.sockets = this.sockets.filter((item) => item !== entry);
    });
  }

  isSubscribed(topic: string): boolean {
    return this.sockets.some((entry) => entry.topics.has(topic));
  }

  /** Pushes one event to every socket that subscribed to the topic. */
  publish(topic: string, type: string, data: unknown) {
    const seq = (this.seqs.get(topic) ?? 0) + 1;
    this.seqs.set(topic, seq);
    const envelope: Envelope = { v: 1, seq, ts: Date.now(), topic, type, data };
    for (const entry of this.sockets) {
      if (entry.topics.has(topic)) entry.ws.send(JSON.stringify(envelope));
    }
  }

  private changed(id: string, change: string, extra: Record<string, unknown> = {}) {
    this.publish('workspaces', 'workspaces.changed', { id, change, ...extra });
  }

  // --- Workspace behaviour ------------------------------------------------------------

  workspace(id: string): MockWorkspace {
    const workspace = this.workspaces.get(id);
    if (!workspace) throw new Error(`Unknown workspace ${id}`);
    return workspace;
  }

  /** Dependencies before dependents; members of one layer start together. */
  private layers(workspace: MockWorkspace): string[][] {
    const depth = new Map<string, number>();
    const depsOf = (id: string) =>
      workspace.dependencies.filter((e) => e.memberId === id).map((e) => e.dependsOnMemberId);
    const visit = (id: string, seen: Set<string>): number => {
      if (depth.has(id)) return depth.get(id) as number;
      if (seen.has(id)) return 0;
      seen.add(id);
      const value = Math.max(-1, ...depsOf(id).map((dep) => visit(dep, seen))) + 1;
      depth.set(id, value);
      return value;
    };
    for (const item of workspace.members) visit(item.id, new Set());
    const layers: string[][] = [];
    for (const item of workspace.members) {
      const level = depth.get(item.id) ?? 0;
      (layers[level] ??= []).push(item.id);
    }
    return layers.filter(Boolean);
  }

  private graphDto(workspace: MockWorkspace): WorkspaceGraphDto {
    const layers = this.layers(workspace);
    const order = layers.flat();
    return {
      workspaceId: workspace.dto.id,
      members: workspace.members.map((item) => item.id),
      dependencies: workspace.dependencies.map((e) => ({
        memberId: e.memberId,
        dependsOnMemberId: e.dependsOnMemberId,
        condition: e.condition,
      })),
      revision: workspace.dto.graphRevision,
      criticalPath: layers.map((layer) => layer[0] as string),
      layers,
      startOrder: order,
      stopOrder: [...order].reverse(),
    };
  }

  private memberDto(item: MockWorkspaceMember): WorkspaceMemberDto {
    const { envOverrides: _hidden, ...dto } = item;
    void _hidden;
    return { ...dto, envOverrideKeys: Object.keys(item.envOverrides).sort() };
  }

  private nameOf(projectId: string) {
    return this.projects.find((p) => p.id === projectId)?.name ?? projectId;
  }

  private actionName(projectId: string, actionId: string | null) {
    if (!actionId) return null;
    return (
      this.projects.find((p) => p.id === projectId)?.actions.find((a) => a.id === actionId)?.name ??
      null
    );
  }

  private readiness(workspace: MockWorkspace): WorkspaceReadinessDto {
    const members = workspace.members.map((item) => {
      const name = this.actionName(item.projectId, item.actionId);
      const issues: Array<'no_action' | 'action_not_found'> =
        item.actionId === null ? ['no_action'] : name === null ? ['action_not_found'] : [];
      return {
        memberId: item.id,
        projectId: item.projectId,
        projectName: this.nameOf(item.projectId),
        actionId: item.actionId,
        actionName: name,
        ready: issues.length === 0,
        issues,
      };
    });
    return {
      workspaceId: workspace.dto.id,
      ready: members.every((m) => m.ready),
      members,
      issues: members.flatMap((m) =>
        m.issues.map((code) => ({ memberId: m.memberId, projectId: m.projectId, code })),
      ),
    };
  }

  private statusDto(workspace: MockWorkspace): WorkspaceStatusDto {
    const active = workspace.runs.find((run) => run.status === 'in_progress');
    return {
      workspaceId: workspace.dto.id,
      activeRunId: active?.id ?? null,
      members: workspace.members.map((item) => ({
        memberId: item.id,
        projectId: item.projectId,
        actionId: item.actionId,
        state: item.actionId === null ? 'unconfigured' : (workspace.live.get(item.id) ?? 'idle'),
        executionId: workspace.executions.get(item.id) ?? null,
        lastState: (workspace.lastStates.get(item.id) ?? null) as never,
      })),
    };
  }

  private newRun(
    workspace: MockWorkspace,
    operation: 'start' | 'stop',
    options: { skipUnconfigured?: boolean } = {},
  ): WorkspaceRunDto {
    this.idCounter += 1;
    const layers = this.layers(workspace);
    const order = operation === 'start' ? layers : [...layers].reverse();
    const members: WorkspaceRunMemberDto[] = order.flatMap((layer, depth) =>
      layer.map((id) => {
        const item = workspace.members.find((m) => m.id === id) as MockWorkspaceMember;
        const skipped = operation === 'start' && item.actionId === null && options.skipUnconfigured;
        return {
          memberId: id,
          projectId: item.projectId,
          projectName: this.nameOf(item.projectId),
          actionId: item.actionId,
          actionName: this.actionName(item.projectId, item.actionId),
          layer: depth,
          state: (skipped
            ? 'skipped'
            : operation === 'start'
              ? 'pending'
              : 'stopping') as WorkspaceMemberStateDto,
          executionId: null,
          blockedBy: [],
          reason: skipped ? 'No start action is configured.' : null,
          ...(skipped ? { reasonCode: 'no_start_action' as const } : {}),
          attempt: 0,
          maxAttempts: 1,
          nextRetryAt: null,
          startedAt: null,
          endedAt: null,
          tolerated: false,
          overridden: false,
          updatedAt: Date.now(),
        };
      }),
    );
    const run: WorkspaceRunDto = {
      id: `run-${this.idCounter}`,
      workspaceId: workspace.dto.id,
      operation,
      status: 'in_progress',
      startedAt: Date.now(),
      finishedAt: null,
      scope: null,
      resumeOf: null,
      summary: summarize([]),
      failurePolicy: 'continue',
      maxConcurrency: null,
      graphRevision: 1,
      members,
    };
    run.summary = summarize(run.members);
    workspace.runs.unshift(run);
    this.settleRun(workspace, run);
    return run;
  }

  /** Recomputes the run status the way the server derives it from its members. */
  private settleRun(workspace: MockWorkspace, run: WorkspaceRunDto) {
    run.summary = summarize(run.members);
    const states = run.members.map((m) => m.state);
    const moving = states.some(
      (s) =>
        s === 'pending' ||
        s === 'queued' ||
        s === 'starting' ||
        s === 'stopping' ||
        s === 'retrying',
    );
    if (moving) {
      run.status = 'in_progress';
      run.finishedAt = null;
      return;
    }
    const bad = states.some((s) => s === 'failed' || s === 'blocked');
    const good = states.some((s) => s === 'running' || s === 'succeeded' || s === 'stopped');
    run.status = bad ? (good ? 'partial' : 'failed') : 'completed';
    run.finishedAt = Date.now();
    void workspace;
  }

  /** Moves one member of a run and pushes the complete snapshot (as the server does). */
  advance(
    workspaceId: string,
    runId: string,
    memberId: string,
    state: WorkspaceMemberStateDto,
    patch: Partial<WorkspaceRunMemberDto> = {},
  ) {
    const workspace = this.workspace(workspaceId);
    const run = workspace.runs.find((item) => item.id === runId);
    const target = run?.members.find((item) => item.memberId === memberId);
    if (!run || !target) throw new Error(`Unknown run member ${runId}/${memberId}`);
    target.state = state;
    target.updatedAt = Date.now();
    if (state === 'starting' || state === 'running') {
      const executionId = `exec-${memberId}`;
      target.executionId = executionId;
      workspace.executions.set(memberId, executionId);
    }
    Object.assign(target, patch);
    workspace.live.set(
      memberId,
      state === 'running' ? 'running' : state === 'starting' ? 'starting' : 'idle',
    );
    if (state === 'failed') this.blockDependents(workspace, run, memberId);
    this.settleRun(workspace, run);
    this.publish(`workspace:${workspaceId}`, 'workspace.run', { run: structuredClone(run) });
    this.changed(workspaceId, 'run', {
      runId: run.id,
      operation: run.operation,
      status: run.status,
    });
  }

  private blockDependents(workspace: MockWorkspace, run: WorkspaceRunDto, failedId: string) {
    const blocked = new Set<string>([failedId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const edgeItem of workspace.dependencies) {
        if (blocked.has(edgeItem.dependsOnMemberId) && !blocked.has(edgeItem.memberId)) {
          blocked.add(edgeItem.memberId);
          const target = run.members.find((m) => m.memberId === edgeItem.memberId);
          if (target && target.state === 'pending') {
            target.state = 'blocked';
            target.blockedBy = [failedId];
            const blocker = this.nameOf(
              run.members.find((m) => m.memberId === failedId)?.projectId ?? '',
            );
            target.reason = `Blocked because a dependency did not start: ${blocker}.`;
            target.reasonCode = 'dependency_blocked';
            target.reasonParams = { names: blocker };
            target.updatedAt = Date.now();
          }
          grew = true;
        }
      }
    }
  }

  // --- Workflow behaviour -------------------------------------------------------------

  /** Mirrors the core validator's messages closely enough for the UI (paths like nodes[1].host). */
  private validateDefinition(definition: unknown): Array<{ path: string; message: string }> {
    const issues: Array<{ path: string; message: string }> = [];
    const def = definition as {
      nodes?: Array<Record<string, unknown>>;
      edges?: Array<Record<string, unknown>>;
    };
    const nodes = def.nodes ?? [];
    const edges = def.edges ?? [];
    const ids = new Set<string>();
    nodes.forEach((node, index) => {
      for (const key of Object.keys(node)) {
        if (REMOTE_KEYS.includes(key.toLowerCase())) {
          issues.push({
            path: `nodes[${index}].${key}`,
            message: `Remote targets are not supported (property "${key}"). Workflows run locally only.`,
          });
        }
      }
      if (node.type === 'action' && !node.actionId) {
        issues.push({
          path: `nodes[${index}].actionId`,
          message: 'An action node needs an actionId.',
        });
      }
      if (
        node.type === 'script' &&
        !(node.script as { executable?: string } | undefined)?.executable
      ) {
        issues.push({
          path: `nodes[${index}].script`,
          message: 'A script node needs a script.executable.',
        });
      }
      if (typeof node.id === 'string') ids.add(node.id);
    });
    edges.forEach((item, index) => {
      if (!ids.has(String(item.from)) || !ids.has(String(item.to))) {
        issues.push({
          path: `edges[${index}]`,
          message: `Edge ${item.from} -> ${item.to} names an unknown node.`,
        });
      }
    });
    // A cycle is reported on the edge that closes it.
    const outgoing = new Map<string, string[]>();
    edges.forEach((item) => {
      const list = outgoing.get(String(item.from)) ?? [];
      list.push(String(item.to));
      outgoing.set(String(item.from), list);
    });
    const reaches = (from: string, to: string, seen = new Set<string>()): boolean => {
      if (from === to) return true;
      if (seen.has(from)) return false;
      seen.add(from);
      return (outgoing.get(from) ?? []).some((next) => reaches(next, to, seen));
    };
    edges.forEach((item, index) => {
      if (
        ids.has(String(item.from)) &&
        ids.has(String(item.to)) &&
        reaches(String(item.to), String(item.from))
      ) {
        issues.push({
          path: `edges[${index}]`,
          message: `Edge ${item.from} -> ${item.to} closes a cycle.`,
        });
      }
    });
    return issues;
  }

  private workflowRunDetail(record: MockWorkflowRun): WorkflowRunDetailDto {
    return {
      ...structuredClone(record.run),
      definition: structuredClone(record.definition),
      nodes: structuredClone(record.nodes),
    };
  }

  private pushWorkflowRun(record: MockWorkflowRun) {
    this.publish(`workflow-run:${record.run.id}`, 'workflow.run.state', {
      run: structuredClone(record.run),
    });
    this.publish('workflows', 'workflows.changed', {
      id: record.run.workflowId,
      runId: record.run.id,
      state: record.run.state,
    });
  }

  /** Moves a workflow run and pushes the event. */
  advanceRun(runId: string, state: WorkflowRunStateDto, patch: Partial<WorkflowRunDto> = {}) {
    const record = this.workflowRuns.get(runId);
    if (!record) throw new Error(`Unknown workflow run ${runId}`);
    record.run.state = state;
    if (state === 'running' && record.run.startedAt === null) record.run.startedAt = Date.now();
    if (['succeeded', 'failed', 'cancelled'].includes(state)) record.run.endedAt = Date.now();
    Object.assign(record.run, patch);
    this.pushWorkflowRun(record);
  }

  /** Moves a node of a run and pushes the event. */
  advanceNode(
    runId: string,
    nodeId: string,
    state: WorkflowNodeRunStateDto,
    patch: Partial<WorkflowNodeRunDto> = {},
  ) {
    const record = this.workflowRuns.get(runId);
    const node = record?.nodes.find((item) => item.nodeId === nodeId);
    if (!record || !node) throw new Error(`Unknown workflow node ${runId}/${nodeId}`);
    node.state = state;
    if (state === 'running') {
      node.attempts = Math.max(1, node.attempts);
      node.startedAt ??= Date.now();
    }
    if (['succeeded', 'failed', 'skipped', 'cancelled', 'timed_out'].includes(state)) {
      node.endedAt = Date.now();
    }
    Object.assign(node, patch);
    this.publish(`workflow-run:${runId}`, 'workflow.node.state', {
      runId,
      node: structuredClone(node),
    });
  }

  // --- HTTP ---------------------------------------------------------------------------

  override async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    if (!/^\/(workspaces|workflows|workflow-runs)(\/|$)/.test(path)) return super.handle(route);

    const method = request.method();
    const body = request.postData() ? (JSON.parse(request.postData() as string) as unknown) : null;
    this.requests.push({ method, path, search: url.search, body });
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const data = (payload: unknown, status = 200) => json(status, { data: payload });
    const error = (status: number, code: string, message: string, details?: unknown) =>
      json(status, { error: { code, message, details, requestId: 'req-mock' } });
    const noContent = () => route.fulfill({ status: 204 });
    if (this.latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, this.latencyMs));

    if (path.startsWith('/workspaces')) {
      return this.handleWorkspaces(route, method, path, body, { data, error, noContent });
    }
    return this.handleWorkflows(route, method, path, body, url.searchParams, {
      data,
      json,
      error,
      noContent,
    });
  }

  private async handleWorkspaces(
    _route: Route,
    method: string,
    path: string,
    body: unknown,
    r: {
      data: (payload: unknown, status?: number) => Promise<void>;
      error: (status: number, code: string, message: string, details?: unknown) => Promise<void>;
      noContent: () => Promise<void>;
    },
  ) {
    const notFound = (code: string) =>
      r.error(404, 'NOT_FOUND', `${code} not found`, { errorCode: code });
    const conflict = (code: string, extra: Record<string, unknown> = {}) =>
      r.error(409, 'CONFLICT', code, { errorCode: code, ...extra });

    if (path === '/workspaces') {
      if (method === 'GET') {
        if (this.listFailures > 0) {
          this.listFailures -= 1;
          return r.error(500, 'INTERNAL_ERROR', 'Máy chủ gặp lỗi khi đọc workspace.');
        }
        return r.data(
          [...this.workspaces.values()]
            .map((w) => structuredClone(w.dto))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      }
      if (method === 'POST') {
        const input = body as {
          name: string;
          description?: string;
          sharedEnvProfileId?: string | null;
        };
        if ([...this.workspaces.values()].some((w) => w.dto.name === input.name)) {
          return conflict('WORKSPACE_NAME_CONFLICT');
        }
        this.idCounter += 1;
        const id = `ws-new-${this.idCounter}`;
        const workspace = this.seedWorkspace(id, input.name, [], [], input.description ?? '');
        workspace.dto.sharedEnvProfileId = input.sharedEnvProfileId ?? null;
        this.changed(id, 'created');
        return r.data(workspace.dto, 201);
      }
    }

    const match = path.match(/^\/workspaces\/([^/]+)(?:\/(.*))?$/);
    if (!match) return r.error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
    const workspace = this.workspaces.get(decodeURIComponent(match[1] as string));
    const rest = match[2] ?? '';
    if (!workspace) return notFound('WORKSPACE_NOT_FOUND');
    const id = workspace.dto.id;
    const busyRun = workspace.runs.find((run) => run.status === 'in_progress');

    if (rest === '') {
      if (method === 'GET') {
        return r.data({
          workspace: workspace.dto,
          members: workspace.members.map((m) => this.memberDto(m)),
          dependencies: workspace.dependencies,
        });
      }
      if (method === 'PATCH') {
        const patch = body as Partial<WorkspaceDto>;
        if (
          patch.name &&
          [...this.workspaces.values()].some((w) => w.dto.id !== id && w.dto.name === patch.name)
        ) {
          return conflict('WORKSPACE_NAME_CONFLICT');
        }
        Object.assign(workspace.dto, patch, { updatedAt: Date.now() });
        this.changed(id, 'updated');
        return r.data(workspace.dto);
      }
      if (method === 'DELETE') {
        if (busyRun)
          return conflict('WORKSPACE_BUSY', { runId: busyRun.id, operation: busyRun.operation });
        this.workspaces.delete(id);
        this.changed(id, 'deleted');
        return r.noContent();
      }
    }
    if (rest === 'graph' && method === 'GET') return r.data(this.graphDto(workspace));
    if (rest === 'readiness' && method === 'GET') return r.data(this.readiness(workspace));
    if (rest === 'status' && method === 'GET') {
      if (this.statusFailures > 0) {
        this.statusFailures -= 1;
        return r.error(500, 'INTERNAL_ERROR', 'Không đọc được trạng thái.');
      }
      return r.data(this.statusDto(workspace));
    }

    if (rest === 'members' && method === 'POST') {
      const input = body as {
        projectId: string;
        actionId?: string | null;
        role?: string;
        readiness?: 'running' | 'succeeded';
        envOverrides?: Record<string, string>;
      };
      if (!this.projects.some((p) => p.id === input.projectId)) {
        return r.error(422, 'VALIDATION_FAILED', 'Project not found', {
          errorCode: 'WORKSPACE_REFERENCE_INVALID',
          projectId: input.projectId,
        });
      }
      if (
        workspace.members.some(
          (m) =>
            m.projectId === input.projectId && (m.actionId ?? null) === (input.actionId ?? null),
        )
      ) {
        return conflict('WORKSPACE_MEMBER_CONFLICT');
      }
      this.idCounter += 1;
      const created: MockWorkspaceMember = {
        id: `m-new-${this.idCounter}`,
        workspaceId: id,
        projectId: input.projectId,
        actionId: input.actionId ?? null,
        role: input.role ?? 'service',
        readiness: input.readiness ?? 'running',
        envOverrideKeys: [],
        label: null,
        timeoutMs: null,
        retry: null,
        onError: 'fail',
        enabled: true,
        position: null,
        sortOrder: workspace.members.length,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        envOverrides: input.envOverrides ?? {},
      };
      workspace.members.push(created);
      workspace.live.set(created.id, 'idle');
      this.changed(id, 'graph');
      return r.data(this.memberDto(created), 201);
    }
    const memberMatch = rest.match(/^members\/([^/]+)$/);
    if (memberMatch) {
      const target = workspace.members.find(
        (m) => m.id === decodeURIComponent(memberMatch[1] as string),
      );
      if (!target) return notFound('WORKSPACE_MEMBER_NOT_FOUND');
      if (method === 'PATCH') {
        const patch = body as Partial<MockWorkspaceMember>;
        const { envOverrides, ...fields } = patch;
        Object.assign(target, fields);
        if (envOverrides !== undefined) target.envOverrides = envOverrides;
        target.updatedAt = Date.now();
        this.changed(id, 'graph');
        return r.data(this.memberDto(target));
      }
      if (method === 'DELETE') {
        workspace.members = workspace.members.filter((m) => m.id !== target.id);
        workspace.dependencies = workspace.dependencies.filter(
          (e) => e.memberId !== target.id && e.dependsOnMemberId !== target.id,
        );
        this.changed(id, 'graph');
        return r.noContent();
      }
    }

    if (rest === 'dependencies' && method === 'POST') {
      const input = body as { memberId: string; dependsOnMemberId: string };
      if (input.memberId === input.dependsOnMemberId) {
        return r.error(422, 'VALIDATION_FAILED', 'Self dependency', {
          errorCode: 'WORKSPACE_GRAPH_INVALID',
          reason: 'self_dependency',
          memberId: input.memberId,
        });
      }
      // The new edge closes a cycle when dependsOn already (transitively) depends on memberId.
      const path2 = this.dependencyPath(workspace, input.dependsOnMemberId, input.memberId);
      if (path2) {
        return r.error(422, 'VALIDATION_FAILED', 'Cycle', {
          errorCode: 'WORKSPACE_GRAPH_INVALID',
          reason: 'cycle',
          cycle: [input.memberId, ...path2],
        });
      }
      const created = { workspaceId: id, condition: 'on_ready' as const, ...input };
      workspace.dependencies.push(created);
      this.changed(id, 'graph');
      return r.data(created, 201);
    }
    const depMatch = rest.match(/^dependencies\/([^/]+)\/([^/]+)$/);
    if (depMatch && method === 'DELETE') {
      workspace.dependencies = workspace.dependencies.filter(
        (e) =>
          !(
            e.memberId === decodeURIComponent(depMatch[1] as string) &&
            e.dependsOnMemberId === decodeURIComponent(depMatch[2] as string)
          ),
      );
      this.changed(id, 'graph');
      return r.noContent();
    }

    if (rest === 'start' && method === 'POST') {
      if (this.startBusy || busyRun) {
        this.startBusy = false;
        return conflict('WORKSPACE_BUSY', {
          runId: busyRun?.id ?? 'run-x',
          operation: busyRun?.operation ?? 'start',
        });
      }
      const input = (body ?? {}) as { skipUnconfigured?: boolean };
      const issues = this.readiness(workspace).issues;
      if (issues.length > 0 && !input.skipUnconfigured) {
        return conflict('WORKSPACE_NOT_READY', { issues });
      }
      const run = this.newRun(workspace, 'start', input);
      this.changed(id, 'run', { runId: run.id, operation: 'start', status: run.status });
      return r.data(structuredClone(run), 202);
    }
    if (rest === 'stop' && method === 'POST') {
      if (busyRun?.operation === 'stop') {
        return conflict('WORKSPACE_BUSY', { runId: busyRun.id, operation: 'stop' });
      }
      if (busyRun) {
        // A running start is cancelled first: members that have not started are skipped.
        for (const m of busyRun.members) if (m.state === 'pending') m.state = 'skipped';
        this.settleRun(workspace, busyRun);
      }
      const run = this.newRun(workspace, 'stop');
      this.changed(id, 'run', { runId: run.id, operation: 'stop', status: run.status });
      return r.data(structuredClone(run), 202);
    }
    if (rest === 'runs' && method === 'GET') return r.data(structuredClone(workspace.runs));
    const runMatch = rest.match(/^runs\/([^/]+)$/);
    if (runMatch && method === 'GET') {
      const found = workspace.runs.find((run) => run.id === runMatch[1]);
      return found ? r.data(structuredClone(found)) : notFound('WORKSPACE_RUN_NOT_FOUND');
    }
    return r.error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }

  /** Member ids from `from` back to `target` following "depends on" edges, or null. */
  private dependencyPath(workspace: MockWorkspace, from: string, target: string): string[] | null {
    const visit = (current: string, trail: string[], seen: Set<string>): string[] | null => {
      if (current === target) return [...trail, current];
      if (seen.has(current)) return null;
      seen.add(current);
      for (const e of workspace.dependencies.filter((item) => item.memberId === current)) {
        const found = visit(e.dependsOnMemberId, [...trail, current], seen);
        if (found) return found;
      }
      return null;
    };
    return visit(from, [], new Set());
  }

  /** Finishes a stop run: every member stopped, nothing live. */
  finishStop(workspaceId: string, runId: string) {
    const workspace = this.workspace(workspaceId);
    const run = workspace.runs.find((item) => item.id === runId);
    if (!run) throw new Error(`Unknown run ${runId}`);
    for (const m of run.members) {
      m.state = 'stopped';
      m.updatedAt = Date.now();
      workspace.live.set(m.memberId, 'idle');
    }
    this.settleRun(workspace, run);
    this.publish(`workspace:${workspaceId}`, 'workspace.run', { run: structuredClone(run) });
    this.changed(workspaceId, 'run', { runId, operation: 'stop', status: run.status });
  }

  private async handleWorkflows(
    _route: Route,
    method: string,
    path: string,
    body: unknown,
    query: URLSearchParams,
    r: {
      data: (payload: unknown, status?: number) => Promise<void>;
      json: (status: number, payload: unknown) => Promise<void>;
      error: (status: number, code: string, message: string, details?: unknown) => Promise<void>;
      noContent: () => Promise<void>;
    },
  ) {
    const notFound = (code: string) =>
      r.error(404, 'NOT_FOUND', `${code} not found`, { errorCode: code });
    const invalid = (issues: Array<{ path: string; message: string }>) =>
      r.error(422, 'VALIDATION_FAILED', 'Workflow definition is invalid.', {
        errorCode: 'WORKFLOW_INVALID',
        issues,
      });

    if (path === '/workflows/validate' && method === 'POST') {
      const issues = this.validateDefinition((body as { definition: unknown }).definition);
      return r.data({ valid: issues.length === 0, issues });
    }
    if (path === '/workflows') {
      if (method === 'GET') {
        const templates = query.get('templates');
        const projectId = query.get('projectId');
        return r.data(
          this.workflows
            .filter((w) => templates === null || w.isTemplate === (templates === 'true'))
            .filter((w) => !projectId || w.projectId === projectId)
            .map((w) => structuredClone(w)),
        );
      }
      if (method === 'POST') {
        const input = body as {
          name: string;
          description?: string;
          projectId?: string | null;
          isTemplate?: boolean;
          definition: WorkflowDefinitionDto;
        };
        if (this.workflows.some((w) => w.name === input.name)) {
          return r.error(409, 'CONFLICT', 'Name taken', { errorCode: 'WORKFLOW_NAME_CONFLICT' });
        }
        const issues = this.validateDefinition(input.definition);
        if (issues.length > 0) return invalid(issues);
        this.idCounter += 1;
        const created = makeWorkflow({
          id: `wf-new-${this.idCounter}`,
          name: input.name,
          description: input.description ?? '',
          projectId: input.projectId ?? null,
          isTemplate: input.isTemplate ?? false,
          definition: { nodes: input.definition.nodes, edges: input.definition.edges ?? [] },
        });
        this.workflows.push(created);
        this.publish('workflows', 'workflows.changed', { id: created.id });
        return r.data(created, 201);
      }
    }

    if (path === '/workflow-runs' && method === 'GET') {
      const workflowId = query.get('workflowId');
      const state = query.get('state');
      const limit = Number(query.get('limit') ?? 50);
      const offset = Number(query.get('offset') ?? 0);
      const all = [...this.workflowRuns.values()]
        .map((item) => item.run)
        .filter((run) => !workflowId || run.workflowId === workflowId)
        .filter((run) => !state || run.state === state)
        .sort((a, b) => b.queuedAt - a.queuedAt);
      return r.json(200, {
        data: structuredClone(all.slice(offset, offset + limit)),
        nextCursor: offset + limit < all.length ? String(offset + limit) : null,
      });
    }
    const runMatch = path.match(
      /^\/workflow-runs\/([^/]+)(?:\/(cancel)|\/nodes\/([^/]+)\/output)?$/,
    );
    if (runMatch) {
      const record = this.workflowRuns.get(decodeURIComponent(runMatch[1] as string));
      if (!record) return notFound('WORKFLOW_RUN_NOT_FOUND');
      if (runMatch[3] !== undefined) {
        const node = record.nodes.find(
          (n) => n.nodeId === decodeURIComponent(runMatch[3] as string),
        );
        if (!node) return notFound('WORKFLOW_NODE_NOT_FOUND');
        return r.data({
          runId: record.run.id,
          nodeId: node.nodeId,
          executionId: node.executionId,
          state: node.state,
          exitCode: node.exitCode,
          output: this.nodeOutputs.get(`${record.run.id}/${node.nodeId}`) ?? '',
        });
      }
      if (runMatch[2] === 'cancel' && method === 'POST') {
        if (record.run.state === 'queued' || record.run.state === 'running') {
          for (const node of record.nodes) {
            if (node.state === 'running') {
              node.state = 'cancelled';
              node.endedAt = Date.now();
            } else if (node.state === 'pending') {
              node.state = 'skipped';
              node.reason = 'run cancelled';
              node.reasonCode = 'run_cancelled';
              node.endedAt = Date.now();
            }
          }
          record.run.state = 'cancelled';
          record.run.endedAt = Date.now();
          this.pushWorkflowRun(record);
        }
        return r.data(this.workflowRunDetail(record));
      }
      if (method === 'GET') return r.data(this.workflowRunDetail(record));
    }

    const match = path.match(/^\/workflows\/([^/]+)(?:\/(run))?$/);
    if (!match) return r.error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
    const workflow = this.workflows.find((w) => w.id === decodeURIComponent(match[1] as string));
    if (!workflow) return notFound('WORKFLOW_NOT_FOUND');
    if (match[2] === 'run' && method === 'POST') {
      this.idCounter += 1;
      const run: WorkflowRunDto = {
        id: `wfrun-${this.idCounter}`,
        workflowId: workflow.id,
        workflowName: workflow.name,
        projectId: workflow.projectId,
        trigger: 'manual',
        state: 'queued',
        error: null,
        queuedAt: Date.now(),
        startedAt: null,
        endedAt: null,
      };
      const record: MockWorkflowRun = {
        run,
        definition: structuredClone(workflow.definition),
        nodes: workflow.definition.nodes.map((node) => ({
          runId: run.id,
          nodeId: node.id,
          state: 'pending',
          attempts: 0,
          exitCode: null,
          executionId: null,
          output: '',
          error: null,
          reason: null,
          startedAt: null,
          endedAt: null,
        })),
      };
      this.workflowRuns.set(run.id, record);
      this.publish('workflows', 'workflows.changed', {
        id: workflow.id,
        runId: run.id,
        state: 'queued',
      });
      return r.data(structuredClone(run), 202);
    }
    if (method === 'GET') return r.data(structuredClone(workflow));
    if (method === 'PATCH') {
      const patch = body as Partial<WorkflowDto> & { definition?: WorkflowDefinitionDto };
      if (patch.name && this.workflows.some((w) => w.id !== workflow.id && w.name === patch.name)) {
        return r.error(409, 'CONFLICT', 'Name taken', { errorCode: 'WORKFLOW_NAME_CONFLICT' });
      }
      if (patch.definition) {
        const issues = this.validateDefinition(patch.definition);
        if (issues.length > 0) return invalid(issues);
      }
      Object.assign(workflow, patch, { updatedAt: Date.now() });
      this.publish('workflows', 'workflows.changed', { id: workflow.id });
      return r.data(structuredClone(workflow));
    }
    if (method === 'DELETE') {
      this.workflows = this.workflows.filter((w) => w.id !== workflow.id);
      this.publish('workflows', 'workflows.changed', { id: workflow.id });
      return r.noContent();
    }
    return r.error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }
}

/**
 * Serves the mocked API. With `realtime: true` the `/ws` socket stays open and `api.publish`
 * reaches the page; otherwise it closes at once so screens fall back to polling.
 */
export async function installWorkspaceMock(
  page: Page,
  api: WorkspacesWorkflowsApi,
  options: { realtime?: boolean } = {},
) {
  await page.route('**/api/v1/**', (route) => api.handle(route));
  await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    if (options.realtime) api.attachSocket(ws);
    else void ws.close();
  });
}
