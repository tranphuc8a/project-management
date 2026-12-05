import type {
  WorkspaceDependencyDto,
  WorkspaceMemberDto,
  WorkspaceRunDto,
  WorkspaceRunHeaderDto,
  WorkspaceRunMemberDto,
  WorkspaceStatusDto,
  DagEdgeCondition,
} from '@dwp/contracts';

export function member(
  id: string,
  overrides: Partial<WorkspaceMemberDto> = {},
): WorkspaceMemberDto {
  return {
    id,
    workspaceId: 'ws',
    projectId: `p-${id}`,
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
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

/** Members listed in order get ascending `sortOrder`. */
export function members(...ids: string[]): WorkspaceMemberDto[] {
  return ids.map((id, index) => member(id, { sortOrder: index }));
}

/** `dep('web', 'api')`: web depends on api. */
export function dep(
  memberId: string,
  dependsOnMemberId: string,
  condition: DagEdgeCondition = 'on_ready',
): WorkspaceDependencyDto {
  return { workspaceId: 'ws', memberId, dependsOnMemberId, condition };
}

export function runMember(
  memberId: string,
  state: WorkspaceRunMemberDto['state'],
  overrides: Partial<WorkspaceRunMemberDto> = {},
): WorkspaceRunMemberDto {
  return {
    memberId,
    projectId: `p-${memberId}`,
    projectName: memberId,
    actionId: `a-${memberId}`,
    actionName: 'Run',
    layer: 0,
    state,
    executionId: null,
    blockedBy: [],
    reason: null,
    attempt: 0,
    maxAttempts: 1,
    nextRetryAt: null,
    startedAt: null,
    endedAt: null,
    tolerated: false,
    overridden: false,
    updatedAt: 1,
    ...overrides,
  };
}

export function run(
  id: string,
  runMembers: WorkspaceRunMemberDto[],
  overrides: Partial<WorkspaceRunDto> = {},
): WorkspaceRunDto {
  return {
    id,
    workspaceId: 'ws',
    operation: 'start',
    status: 'in_progress',
    startedAt: 1000,
    finishedAt: null,
    scope: null,
    resumeOf: null,
    summary: {
      total: runMembers.length,
      waiting: 0,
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
    members: runMembers,
    ...overrides,
  };
}

export function status(
  entries: Record<string, 'unconfigured' | 'idle' | 'starting' | 'running'>,
): WorkspaceStatusDto {
  return {
    workspaceId: 'ws',
    activeRunId: null,
    members: Object.entries(entries).map(([memberId, state]) => ({
      memberId,
      projectId: `p-${memberId}`,
      actionId: `a-${memberId}`,
      state,
      executionId: state === 'running' ? `exec-${memberId}` : null,
      lastState: null,
    })),
  };
}

/** A layered DAG of `width` x `depth` members; each member depends on two of the layer before. */
export function wideGraph(
  width: number,
  depth: number,
): {
  members: WorkspaceMemberDto[];
  dependencies: WorkspaceDependencyDto[];
  layers: string[][];
} {
  const layers: string[][] = [];
  const all: WorkspaceMemberDto[] = [];
  const deps: WorkspaceDependencyDto[] = [];
  for (let d = 0; d < depth; d += 1) {
    const layer: string[] = [];
    for (let w = 0; w < width; w += 1) {
      const id = `n${d}-${w}`;
      layer.push(id);
      all.push(member(id, { sortOrder: all.length }));
      if (d > 0) {
        deps.push(dep(id, `n${d - 1}-${w}`));
        deps.push(dep(id, `n${d - 1}-${(w + 1) % width}`));
      }
    }
    layers.push(layer);
  }
  return { members: all, dependencies: deps, layers };
}

/** A run without its members, as `workspace.run.state` carries it. */
export function headerOf(source: WorkspaceRunDto): WorkspaceRunHeaderDto {
  return Object.fromEntries(
    Object.entries(source).filter(([key]) => key !== 'members'),
  ) as WorkspaceRunHeaderDto;
}
