import type { Page, Route } from '@playwright/test';
import type {
  DagEdgeCondition,
  ReplaceWorkspaceGraphRequest,
  WorkspaceDependencyDto,
  WorkspaceDetailDto,
  WorkspaceGraphIssueDto,
  WorkspaceMemberStateDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
} from '@dwp/contracts';
import { expect } from '@playwright/test';
import { mockProject, type MockProject } from './support';
import { WorkspacesWorkflowsApi, installWorkspaceMock } from './workspaces-workflows-support';

// Helpers of the Workspace DAG canvas e2e (FB-D3). They only use the public surface of the shared
// workspaces mock (`seedWorkspace`, `workspace()`, `publish`), so FB-D2's edits to that file do
// not collide with this one.

type SeedMember = Parameters<WorkspacesWorkflowsApi['seedWorkspace']>[2][number];

export const DAG_WS = 'ws-dag';
const TOPIC = `workspace:${DAG_WS}`;

export type DagSeed = {
  /** Ids in start order, with the projects they run. */
  ids: string[];
  projects: MockProject[];
  members: SeedMember[];
  dependencies: WorkspaceDependencyDto[];
};

function seedMember(index: number, id: string): { project: MockProject; member: SeedMember } {
  const project = mockProject({
    id: `p-${id}`,
    name: `svc-${id}`,
    actions: [{ id: `a-${id}`, category: 'run', name: 'Run' }],
  });
  return {
    project,
    member: {
      id,
      workspaceId: DAG_WS,
      projectId: project.id,
      actionId: `a-${id}`,
      role: 'service',
      readiness: 'running',
      envOverrideKeys: [],
      label: null,
      timeoutMs: null,
      retry: null,
      onError: 'fail',
      enabled: true,
      position: null,
      sortOrder: index,
      createdAt: 1,
      updatedAt: 1,
      envOverrides: {},
    },
  };
}

const dependency = (
  memberId: string,
  dependsOnMemberId: string,
  condition: DagEdgeCondition = 'on_ready',
): WorkspaceDependencyDto => ({ workspaceId: DAG_WS, memberId, dependsOnMemberId, condition });

function assemble(ids: string[], dependencies: WorkspaceDependencyDto[]): DagSeed {
  const built = ids.map((id, index) => seedMember(index, id));
  return {
    ids,
    projects: built.map((item) => item.project),
    members: built.map((item) => item.member),
    dependencies,
  };
}

/** db -> api (on_success) -> web, db -> worker (on_complete) -> web, api -> alert (on_failure). */
export function smallGraph(): DagSeed {
  return assemble(
    ['db', 'cache', 'api', 'worker', 'web', 'alert'],
    [
      dependency('api', 'db'),
      dependency('api', 'cache', 'on_success'),
      dependency('worker', 'db', 'on_complete'),
      dependency('web', 'api', 'on_success'),
      dependency('web', 'worker'),
      dependency('alert', 'api', 'on_failure'),
    ],
  );
}

/** `width` x `depth` members; each depends on two of the layer before (a dense, crossing graph). */
export function wideGraph(width: number, depth: number): DagSeed {
  const ids: string[] = [];
  const dependencies: WorkspaceDependencyDto[] = [];
  for (let d = 0; d < depth; d += 1) {
    for (let w = 0; w < width; w += 1) {
      const id = `n${d}-${w}`;
      ids.push(id);
      if (d > 0) {
        dependencies.push(dependency(id, `n${d - 1}-${w}`));
        dependencies.push(dependency(id, `n${d - 1}-${(w + 1) % width}`));
      }
    }
  }
  return assemble(ids, dependencies);
}

/** No members yet, but the projects `ids` exist (svc-<id>, one action each) for the palette. */
export function emptyGraph(ids: string[]): DagSeed {
  return {
    ids: [],
    projects: ids.map((id, index) => seedMember(index, id).project),
    members: [],
    dependencies: [],
  };
}

export function dagApi(seed: DagSeed): WorkspacesWorkflowsApi {
  const api = new WorkspacesWorkflowsApi(seed.projects);
  api.seedWorkspace(
    DAG_WS,
    'dag-demo',
    seed.members,
    seed.dependencies,
    'Workspace de thu canvas.',
  );
  return api;
}

let stamp = 1_000;
const nextStamp = () => (stamp += 1);

function runMember(
  api: WorkspacesWorkflowsApi,
  memberId: string,
  state: WorkspaceMemberStateDto,
  patch: Partial<WorkspaceRunMemberDto> = {},
): WorkspaceRunMemberDto {
  const item = api.workspace(DAG_WS).members.find((m) => m.id === memberId);
  if (!item) throw new Error(`no member ${memberId}`);
  return {
    memberId,
    projectId: item.projectId,
    projectName: `svc-${memberId}`,
    actionId: item.actionId,
    actionName: 'Run',
    layer: 0,
    state,
    executionId: state === 'running' || state === 'succeeded' ? `exec-${memberId}` : null,
    blockedBy: [],
    reason: null,
    attempt: 0,
    maxAttempts: 1,
    nextRetryAt: null,
    startedAt: state === 'pending' ? null : Date.now() - 5_000,
    endedAt: null,
    tolerated: false,
    overridden: false,
    updatedAt: nextStamp(),
    ...patch,
  };
}

/** Puts an in-progress run in the mock (every member `pending`) and returns its id. */
export function seedRun(
  api: WorkspacesWorkflowsApi,
  states: Record<string, WorkspaceMemberStateDto> = {},
): string {
  const workspace = api.workspace(DAG_WS);
  const members = workspace.members.map((m) => runMember(api, m.id, states[m.id] ?? 'pending'));
  const run: WorkspaceRunDto = {
    id: 'run-dag-1',
    workspaceId: DAG_WS,
    operation: 'start',
    status: 'in_progress',
    startedAt: Date.now() - 10_000,
    finishedAt: null,
    scope: null,
    resumeOf: null,
    summary: {
      total: members.length,
      waiting: members.length,
      active: 0,
      succeeded: 0,
      failed: 0,
      tolerated: 0,
      blocked: 0,
      skipped: 0,
      stopped: 0,
    },
    failurePolicy: 'continue',
    maxConcurrency: null,
    graphRevision: 1,
    members,
  };
  workspace.runs.unshift(run);
  return run.id;
}

/** Pushes one `workspace.node.state` delta (and keeps the REST copy of the run in step). */
export function pushNode(
  api: WorkspacesWorkflowsApi,
  runId: string,
  memberId: string,
  state: WorkspaceMemberStateDto,
  patch: Partial<WorkspaceRunMemberDto> = {},
): WorkspaceRunMemberDto {
  const node = runMember(api, memberId, state, patch);
  const run = api.workspace(DAG_WS).runs.find((item) => item.id === runId);
  const at = run?.members.findIndex((m) => m.memberId === memberId) ?? -1;
  if (run && at >= 0) run.members[at] = node;
  api.publish(TOPIC, 'workspace.node.state', { runId, node });
  return node;
}

export function pushRunState(
  api: WorkspacesWorkflowsApi,
  runId: string,
  status: WorkspaceRunDto['status'],
) {
  const run = api.workspace(DAG_WS).runs.find((item) => item.id === runId);
  if (!run) throw new Error(`no run ${runId}`);
  run.status = status;
  run.finishedAt = status === 'in_progress' ? null : Date.now();
  const { members: _members, ...header } = run;
  void _members;
  api.publish(TOPIC, 'workspace.run.state', { run: header });
}

export async function openCanvas(
  page: Page,
  api: WorkspacesWorkflowsApi,
  options: {
    realtime?: boolean;
    /** false for a workspace without members (no canvas yet) */ stage?: boolean;
  } = {
    realtime: true,
  },
) {
  await installWorkspaceMock(page, api, options);
  await page.goto(`/workspaces/${DAG_WS}?tab=canvas`);
  // The first visit also loads the canvas chunk (and, in dev, Vite may re-optimize it).
  if (options.stage === false) {
    await expect(page.getByTestId('dag-mode')).toBeVisible({ timeout: 30_000 });
    return;
  }
  await expect(page.getByTestId('dag-stage')).toBeVisible({ timeout: 30_000 });
  if (options.realtime) await expect.poll(() => api.isSubscribed(TOPIC)).toBe(true);
}

export const node = (page: Page, id: string) => page.getByTestId(`dag-node-${id}`);

/** The scale of the React Flow viewport (`transform: translate(..) scale(k)`). */
export async function viewportScale(page: Page): Promise<number> {
  const value = await page
    .locator('.react-flow__viewport')
    .evaluate((element) => getComputedStyle(element).transform);
  if (value === 'none') return 1;
  const match = /matrix\(([^,]+),/.exec(value);
  return match ? Number(match[1]) : 1;
}

// --- editing (FB-D4) -----------------------------------------------------------------------------

type GraphBody = ReplaceWorkspaceGraphRequest;

/**
 * The shared mock without `PUT /graph` and `POST /graph/validate`: this subclass answers them like
 * the server does (cycles, unknown members, `baseRevision`, an active run) so the editor can save.
 */
export class DagEditApi extends WorkspacesWorkflowsApi {
  /** Bodies of the `PUT /graph` calls that reached the server (also the refused ones). */
  puts: GraphBody[] = [];
  validations: GraphBody[] = [];
  /** The next save answers 409 `WORKSPACE_GRAPH_STALE` (and someone else's save bumps the revision). */
  staleNext = false;
  /** Validate answers 500 (the editor must still work with its own checks). */
  validateFails = false;

  /** Another user saved: the revision moves on and clients are told. */
  saveElsewhere(label = 'elsewhere') {
    const workspace = this.workspace(DAG_WS);
    workspace.dto.graphRevision += 1;
    const first = workspace.members[0];
    if (first) first.label = label;
    this.publish('workspaces', 'workspaces.changed', {
      id: DAG_WS,
      change: 'graph',
      revision: workspace.dto.graphRevision,
    });
  }

  private issues(body: GraphBody): WorkspaceGraphIssueDto[] {
    const issues: WorkspaceGraphIssueDto[] = [];
    const ids = new Set<string>();
    for (const member of body.members) {
      if (member.id && ids.has(member.id))
        issues.push({ code: 'duplicate_member', memberId: member.id });
      if (member.id) ids.add(member.id);
    }
    const seen = new Set<string>();
    const dependsOn = new Map<string, string[]>();
    for (const edge of body.dependencies) {
      const key = `${edge.memberId}>${edge.dependsOnMemberId}`;
      if (!ids.has(edge.memberId) || !ids.has(edge.dependsOnMemberId)) {
        issues.push({ code: 'unknown_member', memberId: edge.memberId });
      } else if (edge.memberId === edge.dependsOnMemberId) {
        issues.push({ code: 'self_dependency', memberId: edge.memberId });
      } else if (seen.has(key)) {
        issues.push({
          code: 'duplicate_dependency',
          memberId: edge.memberId,
          dependsOnMemberId: edge.dependsOnMemberId,
        });
      }
      seen.add(key);
      dependsOn.set(edge.memberId, [
        ...(dependsOn.get(edge.memberId) ?? []),
        edge.dependsOnMemberId,
      ]);
    }
    // Cycle by depth-first search over "depends on".
    const state = new Map<string, 1 | 2>();
    const stack: string[] = [];
    const visit = (id: string): string[] | null => {
      state.set(id, 1);
      stack.push(id);
      for (const next of dependsOn.get(id) ?? []) {
        if (state.get(next) === 1) return [...stack.slice(stack.indexOf(next)), next];
        if (!state.has(next)) {
          const found = visit(next);
          if (found) return found;
        }
      }
      stack.pop();
      state.set(id, 2);
      return null;
    };
    for (const id of ids) {
      if (state.has(id)) continue;
      const cycle = visit(id);
      if (cycle) {
        issues.push({ code: 'cycle', cycle });
        break;
      }
    }
    return issues;
  }

  override async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const match = /^\/api\/v1\/workspaces\/([^/]+)\/graph(\/validate)?$/.exec(url.pathname);
    const method = request.method();
    const wanted = match && ((match[2] && method === 'POST') || (!match[2] && method === 'PUT'));
    if (!match || !wanted) return super.handle(route);

    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const failure = (status: number, code: string, errorCode: string, extra = {}) =>
      json(status, {
        error: {
          code,
          message: errorCode,
          details: { errorCode, ...extra },
          requestId: 'req-mock',
        },
      });
    const workspace = this.workspaces.get(decodeURIComponent(match[1] as string));
    if (!workspace) return failure(404, 'NOT_FOUND', 'WORKSPACE_NOT_FOUND');
    const body = JSON.parse(request.postData() ?? '{}') as GraphBody;

    if (match[2]) {
      this.validations.push(body);
      if (this.validateFails) return failure(500, 'INTERNAL_ERROR', 'INTERNAL');
      const issues = this.issues(body);
      const warnings = body.members
        .filter((member) => member.enabled !== false && !member.actionId)
        .map((member) => ({ code: 'no_action' as const, memberId: member.id }));
      return json(200, { data: { valid: issues.length === 0, issues, warnings, layers: [] } });
    }

    this.puts.push(body);
    const busy = workspace.runs.find((run) => run.status === 'in_progress');
    if (busy)
      return failure(409, 'CONFLICT', 'WORKSPACE_BUSY', {
        runId: busy.id,
        operation: busy.operation,
      });
    if (this.staleNext) {
      this.staleNext = false;
      this.saveElsewhere();
      return failure(409, 'CONFLICT', 'WORKSPACE_GRAPH_STALE', {
        revision: workspace.dto.graphRevision,
      });
    }
    if (body.baseRevision !== undefined && body.baseRevision < workspace.dto.graphRevision) {
      return failure(409, 'CONFLICT', 'WORKSPACE_GRAPH_STALE', {
        revision: workspace.dto.graphRevision,
      });
    }
    const issues = this.issues(body);
    if (issues.length > 0) {
      return failure(422, 'VALIDATION_FAILED', 'WORKSPACE_GRAPH_INVALID', {
        reason: issues[0]?.code,
        cycle: issues[0]?.cycle,
      });
    }

    const old = new Map(workspace.members.map((member) => [member.id, member]));
    workspace.members = body.members.map((input, index) => {
      const keep = input.id ? old.get(input.id) : undefined;
      return {
        id: input.id ?? `m-new-${index}`,
        workspaceId: DAG_WS,
        projectId: input.projectId,
        actionId: input.actionId ?? null,
        role: input.role ?? keep?.role ?? 'service',
        readiness: input.readiness ?? keep?.readiness ?? 'running',
        envOverrideKeys: keep?.envOverrideKeys ?? [],
        label: input.label ?? null,
        timeoutMs: input.timeoutMs ?? null,
        retry: input.retry ?? null,
        onError: input.onError ?? 'fail',
        enabled: input.enabled ?? true,
        position: input.position ?? null,
        sortOrder: index,
        createdAt: keep?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
        envOverrides: keep?.envOverrides ?? {},
      };
    });
    for (const member of workspace.members) {
      if (!workspace.live.has(member.id)) workspace.live.set(member.id, 'idle');
    }
    workspace.dependencies = body.dependencies.map((edge) => ({
      workspaceId: DAG_WS,
      memberId: edge.memberId,
      dependsOnMemberId: edge.dependsOnMemberId,
      condition: edge.condition ?? 'on_ready',
    }));
    if (body.settings?.maxConcurrency !== undefined)
      workspace.dto.maxConcurrency = body.settings.maxConcurrency;
    if (body.settings?.failurePolicy) workspace.dto.failurePolicy = body.settings.failurePolicy;
    workspace.dto.graphRevision += 1;
    workspace.dto.updatedAt = Date.now();
    this.publish('workspaces', 'workspaces.changed', {
      id: DAG_WS,
      change: 'graph',
      revision: workspace.dto.graphRevision,
    });
    const detail: WorkspaceDetailDto = {
      workspace: structuredClone(workspace.dto),
      members: workspace.members.map(({ envOverrides: _hidden, ...member }) => {
        void _hidden;
        return structuredClone(member);
      }),
      dependencies: structuredClone(workspace.dependencies),
    };
    return json(200, { data: detail });
  }
}

export function dagEditApi(seed: DagSeed): DagEditApi {
  const api = new DagEditApi(seed.projects);
  api.seedWorkspace(
    DAG_WS,
    'dag-demo',
    seed.members,
    seed.dependencies,
    'Workspace de thu canvas.',
  );
  return api;
}

/** Picks a mode in the Run | Edit switch (the radio input itself is hidden by Segmented). */
export async function pickMode(page: Page, name: RegExp | string) {
  await page.getByTestId('dag-mode').locator('label').filter({ hasText: name }).click();
}

/** Same as `openCanvas`, then switches to the Edit mode. */
export async function openEditor(
  page: Page,
  api: WorkspacesWorkflowsApi,
  options: { realtime?: boolean } = { realtime: true },
) {
  await openCanvas(page, api, options);
  await pickMode(page, /^(Sửa|Edit)$/);
  await expect(page.getByTestId('dag-edit-toolbar')).toBeVisible({ timeout: 30_000 });
}
