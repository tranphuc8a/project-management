import type {
  WorkspaceDependencyDto,
  WorkspaceDetailDto,
  WorkspaceDto,
  WorkspaceGraphDto,
  WorkspaceMemberDto,
  WorkspaceGraphValidationDto,
  WorkspaceMemberLiveDto,
  WorkspaceNodeDetailDto,
  WorkspaceReadinessDto,
  WorkspaceRunAttemptDto,
  WorkspaceRunDto,
  WorkspaceRunHeaderDto,
  WorkspaceRunMemberDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import type {
  WorkspaceGraphValidation,
  WorkspaceGraphView,
  WorkspaceMemberLive,
  WorkspaceNodeDetail,
  WorkspaceReadiness,
  WorkspaceRun,
  WorkspaceRunHeader,
  WorkspaceRunMember,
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
    maxConcurrency: record.maxConcurrency,
    failurePolicy: record.failurePolicy,
    graphRevision: record.graphRevision,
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
    label: record.label,
    timeoutMs: record.timeoutMs,
    retry: record.retry,
    onError: record.onError,
    enabled: record.enabled,
    position: record.position,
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
    condition: record.condition,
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
    revision: view.revision,
    criticalPath: [...view.criticalPath],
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

export function toGraphValidationDto(
  result: WorkspaceGraphValidation,
): WorkspaceGraphValidationDto {
  return {
    valid: result.valid,
    issues: result.issues.map((issue) => ({
      ...issue,
      ...('cycle' in issue && issue.cycle ? { cycle: [...issue.cycle] } : {}),
    })),
    warnings: result.warnings.map((warning) => ({
      ...warning,
      ...(warning.params ? { params: { ...warning.params } } : {}),
    })),
    layers: result.layers.map((layer) => [...layer]),
  };
}

export function toRunMemberDto(member: WorkspaceRunMember): WorkspaceRunMemberDto {
  return {
    ...member,
    blockedBy: [...member.blockedBy],
    ...(member.reasonParams ? { reasonParams: { ...member.reasonParams } } : {}),
  };
}

export function toRunHeaderDto(run: WorkspaceRunHeader): WorkspaceRunHeaderDto {
  return {
    id: run.id,
    workspaceId: run.workspaceId,
    operation: run.operation,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    scope: run.scope ? { ...run.scope, memberIds: [...run.scope.memberIds] } : null,
    resumeOf: run.resumeOf,
    summary: { ...run.summary },
    failurePolicy: run.failurePolicy,
    maxConcurrency: run.maxConcurrency,
    graphRevision: run.graphRevision,
  };
}

export function toRunDto(run: WorkspaceRun): WorkspaceRunDto {
  return { ...toRunHeaderDto(run), members: run.members.map(toRunMemberDto) };
}

export function toNodeDetailDto(detail: WorkspaceNodeDetail): WorkspaceNodeDetailDto {
  return {
    runId: detail.runId,
    member: toRunMemberDto(detail.member),
    attempts: detail.attempts.map((attempt): WorkspaceRunAttemptDto => ({
      attempt: attempt.attempt,
      executionId: attempt.executionId,
      state: attempt.state,
      exitCode: attempt.exitCode,
      ...(attempt.reasonCode ? { reasonCode: attempt.reasonCode } : {}),
      startedAt: attempt.startedAt,
      endedAt: attempt.endedAt,
    })),
    adHoc: detail.adHoc.map((entry) => ({ ...entry })),
  };
}

export function toMemberLiveDto(member: WorkspaceMemberLive): WorkspaceMemberLiveDto {
  return {
    memberId: member.memberId,
    state: member.state,
    executionId: member.executionId,
    lastState: member.lastState,
  };
}
