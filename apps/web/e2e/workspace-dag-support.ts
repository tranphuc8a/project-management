import type { Page } from '@playwright/test';
import type {
  DagEdgeCondition,
  WorkspaceDependencyDto,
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
  options: { realtime?: boolean } = { realtime: true },
) {
  await installWorkspaceMock(page, api, options);
  await page.goto(`/workspaces/${DAG_WS}?tab=canvas`);
  // The first visit also loads the canvas chunk (and, in dev, Vite may re-optimize it).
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
