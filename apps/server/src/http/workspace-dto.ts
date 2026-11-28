import type {
  WorkspaceDependencyDto,
  WorkspaceDetailDto,
  WorkspaceDto,
  WorkspaceGraphDto,
  WorkspaceMemberDto,
  WorkspaceReadinessDto,
  WorkspaceRunDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import type {
  WorkspaceGraphView,
  WorkspaceReadiness,
  WorkspaceRun,
  WorkspaceStatus,
} from '@dwp/modules';
import type {
  WorkspaceDependencyRecord,
  WorkspaceDetailRecord,
  WorkspaceMemberRecord,
  WorkspaceRecord,
} from '@dwp/storage';

export function toWorkspaceDto(record: WorkspaceRecord): WorkspaceDto {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    sharedEnvProfileId: record.sharedEnvProfileId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/** Environment override values never leave the backend: only their names are returned. */
export function toMemberDto(record: WorkspaceMemberRecord): WorkspaceMemberDto {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    projectId: record.projectId,
    actionId: record.actionId,
    role: record.role,
    readiness: record.readiness,
    envOverrideKeys: Object.keys(record.envOverrides).sort(),
    sortOrder: record.sortOrder,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function toDependencyDto(record: WorkspaceDependencyRecord): WorkspaceDependencyDto {
  return {
    workspaceId: record.workspaceId,
    memberId: record.memberId,
    dependsOnMemberId: record.dependsOnMemberId,
  };
}

export function toDetailDto(detail: WorkspaceDetailRecord): WorkspaceDetailDto {
  return {
    workspace: toWorkspaceDto(detail.workspace),
    members: detail.members.map(toMemberDto),
    dependencies: detail.dependencies.map(toDependencyDto),
  };
}

export function toGraphDto(view: WorkspaceGraphView): WorkspaceGraphDto {
  return {
    workspaceId: view.workspaceId,
    members: [...view.members],
    dependencies: view.dependencies.map((edge) => ({ ...edge })),
    layers: view.layers.map((layer) => [...layer]),
    startOrder: [...view.startOrder],
    stopOrder: [...view.stopOrder],
  };
}

export function toReadinessDto(readiness: WorkspaceReadiness): WorkspaceReadinessDto {
  return {
    workspaceId: readiness.workspaceId,
    ready: readiness.ready,
    members: readiness.members.map((member) => ({ ...member, issues: [...member.issues] })),
    issues: readiness.issues.map((issue) => ({ ...issue })),
  };
}

export function toStatusDto(status: WorkspaceStatus): WorkspaceStatusDto {
  return {
    workspaceId: status.workspaceId,
    members: status.members.map((member) => ({ ...member })),
    activeRunId: status.activeRunId,
  };
}

export function toRunDto(run: WorkspaceRun): WorkspaceRunDto {
  return {
    id: run.id,
    workspaceId: run.workspaceId,
    operation: run.operation,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    members: run.members.map((member) => ({ ...member, blockedBy: [...member.blockedBy] })),
  };
}
