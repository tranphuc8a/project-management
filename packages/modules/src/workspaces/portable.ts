import { randomUUID } from 'node:crypto';
import { wouldCreateCycle } from '@dwp/core';
import {
  WORKSPACE_EXPORT_FORMAT,
  WORKSPACE_EXPORT_VERSION,
  type WorkspaceExportFile,
  type WorkspaceImportCandidateDto,
  type WorkspaceImportIssueDto,
  type WorkspaceImportMemberDto,
  type WorkspaceImportReportDto,
  type WorkspaceImportResolution,
  type WorkspaceImportWarningDto,
} from '@dwp/contracts';
import type {
  ActionRecord,
  ProjectRecord,
  ReplaceWorkspaceGraphInput,
  WorkspaceDetailRecord,
} from '@dwp/storage';

/**
 * Export and import of ONE workspace graph as readable JSON (`docs/design/15-workspace-dag.md`,
 * 2.8). The file carries the configuration (nodes, edges, policies, positions) and nothing else:
 * no run history, no environment values, no ids of this database. Projects are found again by
 * path, then by name. Import never overwrites: it always makes a NEW workspace, and everything
 * it cannot place by itself is reported for the user to settle.
 */

/** Most candidates a report lists for a node that has no match. */
const CANDIDATE_LIMIT = 200;

// --- export --------------------------------------------------------------------------------------

export interface ExportLookup {
  project(projectId: string): { name: string; path: string } | null;
  actionName(actionId: string): string | null;
}

/** The file for a workspace. Node keys are `n1`, `n2`, ... in display order. */
export function buildExport(
  detail: WorkspaceDetailRecord,
  lookup: ExportLookup,
  now: number,
): WorkspaceExportFile {
  const keyOf = new Map(detail.members.map((member, index) => [member.id, `n${index + 1}`]));
  return {
    format: WORKSPACE_EXPORT_FORMAT,
    version: WORKSPACE_EXPORT_VERSION,
    exportedAt: now,
    workspace: {
      name: detail.workspace.name,
      description: detail.workspace.description,
      maxConcurrency: detail.workspace.maxConcurrency,
      failurePolicy: detail.workspace.failurePolicy,
    },
    members: detail.members.map((member) => {
      const project = lookup.project(member.projectId) ?? {
        name: member.projectId,
        path: '',
      };
      const envKeys = Object.keys(member.envOverrides).sort();
      return {
        key: keyOf.get(member.id) as string,
        project,
        actionName: member.actionId === null ? null : lookup.actionName(member.actionId),
        role: member.role,
        readiness: member.readiness,
        label: member.label,
        timeoutMs: member.timeoutMs,
        retry: member.retry,
        onError: member.onError,
        enabled: member.enabled,
        position: member.position,
        ...(envKeys.length > 0 ? { envOverrideKeys: envKeys } : {}),
      };
    }),
    dependencies: detail.dependencies.map((edge) => ({
      member: keyOf.get(edge.memberId) as string,
      dependsOn: keyOf.get(edge.dependsOnMemberId) as string,
      condition: edge.condition,
    })),
  };
}

// --- import --------------------------------------------------------------------------------------

export interface ImportInput {
  file: WorkspaceExportFile;
  /** Name for the new workspace; default: the file's. */
  name?: string | undefined;
  resolutions?: Readonly<Record<string, WorkspaceImportResolution>> | undefined;
  /** Active (not archived) projects of this machine. */
  projects: readonly ProjectRecord[];
  /** A project by id, archived or not (for a node the user pointed at a project). */
  getProject(projectId: string): ProjectRecord | null;
  actionsOf(projectId: string): readonly ActionRecord[];
  /** Names of the workspaces that exist. */
  existingNames: readonly string[];
}

export interface ImportPlan {
  report: WorkspaceImportReportDto;
  /** The workspace the file describes, once the report is clean; otherwise null. */
  create: {
    name: string;
    description: string;
    maxConcurrency: number | null;
    failurePolicy: 'continue' | 'fail_fast';
    graph: ReplaceWorkspaceGraphInput;
  } | null;
}

/** Separators and case do not tell two machines' spellings of a path apart. */
export function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function candidateOf(project: ProjectRecord): WorkspaceImportCandidateDto {
  return { id: project.id, name: project.name, path: project.path };
}

function actionIdOf(actions: readonly ActionRecord[], name: string): string | null {
  const exact = actions.find((action) => action.name === name);
  if (exact) return exact.id;
  const lower = name.trim().toLowerCase();
  return actions.find((action) => action.name.trim().toLowerCase() === lower)?.id ?? null;
}

/**
 * Reads the file against this machine without writing anything: which project each node maps to,
 * what is missing or ambiguous, and what would be lost. `create` is set only when nothing blocks.
 */
export function planImport(input: ImportInput): ImportPlan {
  const { file } = input;
  const issues: WorkspaceImportIssueDto[] = [];
  const warnings: WorkspaceImportWarningDto[] = [];
  const name = (input.name ?? file.workspace.name).trim();
  const empty = (members: WorkspaceImportMemberDto[]): ImportPlan => ({
    report: { canApply: false, name, members, dependencyCount: 0, issues, warnings },
    create: null,
  });

  if (file.version > WORKSPACE_EXPORT_VERSION) {
    issues.push({ code: 'unsupported_version', version: file.version });
    return empty([]);
  }
  if (input.existingNames.includes(name)) issues.push({ code: 'name_conflict', name });

  // Structure of the file: keys, edges and cycles (found edge by edge, like the canvas does).
  const keys = new Set<string>();
  for (const member of file.members) {
    if (keys.has(member.key)) issues.push({ code: 'duplicate_key', key: member.key });
    keys.add(member.key);
  }
  const seen = new Set<string>();
  const accepted: { memberId: string; dependsOnMemberId: string }[] = [];
  for (const edge of file.dependencies) {
    const base = { key: edge.member, dependsOnKey: edge.dependsOn };
    if (!keys.has(edge.member) || !keys.has(edge.dependsOn)) {
      issues.push({ code: 'unknown_key', ...base });
      continue;
    }
    if (edge.member === edge.dependsOn) {
      issues.push({ code: 'self_dependency', ...base });
      continue;
    }
    const id = `${edge.member}\u0000${edge.dependsOn}`;
    if (seen.has(id)) {
      issues.push({ code: 'duplicate_dependency', ...base });
      continue;
    }
    seen.add(id);
    const cycle = wouldCreateCycle({ dependencies: accepted }, edge.member, edge.dependsOn);
    if (cycle) {
      issues.push({ code: 'cycle', ...base, cycle });
      continue;
    }
    accepted.push({ memberId: edge.member, dependsOnMemberId: edge.dependsOn });
  }

  // Projects: the user's choice first, then path, then name.
  const byPath = new Map<string, ProjectRecord[]>();
  const byName = new Map<string, ProjectRecord[]>();
  for (const project of input.projects) {
    const path = normalizePath(project.path);
    byPath.set(path, [...(byPath.get(path) ?? []), project]);
    const lower = project.name.trim().toLowerCase();
    byName.set(lower, [...(byName.get(lower) ?? []), project]);
  }
  const everyone = [...input.projects]
    .sort((left, right) => left.name.localeCompare(right.name))
    .slice(0, CANDIDATE_LIMIT)
    .map(candidateOf);

  const members: WorkspaceImportMemberDto[] = [];
  const kept = new Map<string, { project: ProjectRecord; actionId: string | null }>();
  for (const member of file.members) {
    const dto: WorkspaceImportMemberDto = {
      key: member.key,
      label: member.label ?? null,
      project: member.project,
      match: 'missing',
      projectId: null,
      candidates: [],
      actionName: member.actionName ?? null,
      actionId: null,
      actionMissing: false,
      envOverrideKeys: member.envOverrideKeys ?? [],
    };
    members.push(dto);
    if (dto.envOverrideKeys.length > 0) {
      warnings.push({
        code: 'env_overrides_dropped',
        key: member.key,
        params: { n: dto.envOverrideKeys.length },
      });
    }

    const resolution = input.resolutions?.[member.key];
    let project: ProjectRecord | null = null;
    if (resolution && 'skip' in resolution) {
      dto.match = 'skipped';
      dto.candidates = everyone;
      warnings.push({ code: 'member_skipped', key: member.key });
      continue;
    }
    if (resolution) {
      project = input.getProject(resolution.projectId);
      if (project) {
        dto.match = 'chosen';
        const picked = project;
        dto.candidates = everyone.some((item) => item.id === picked.id)
          ? everyone
          : [candidateOf(picked), ...everyone];
      } else {
        issues.push({ code: 'resolution_invalid', key: member.key });
        dto.candidates = everyone;
        continue;
      }
    } else {
      const samePath = byPath.get(normalizePath(member.project.path)) ?? [];
      const sameName = byName.get(member.project.name.trim().toLowerCase()) ?? [];
      if (member.project.path.trim() !== '' && samePath.length === 1) {
        project = samePath[0] as ProjectRecord;
        dto.match = 'matched';
      } else if (samePath.length === 0 && sameName.length === 1) {
        project = sameName[0] as ProjectRecord;
        dto.match = 'by_name';
        warnings.push({ code: 'project_matched_by_name', key: member.key });
      } else if (samePath.length > 1 || sameName.length > 1) {
        dto.match = 'ambiguous';
        dto.candidates = (samePath.length > 1 ? samePath : sameName).map(candidateOf);
        issues.push({ code: 'project_ambiguous', key: member.key });
        continue;
      } else {
        dto.match = 'missing';
        dto.candidates = everyone;
        issues.push({ code: 'project_missing', key: member.key });
        continue;
      }
    }

    dto.projectId = project.id;
    let actionId: string | null = null;
    if (dto.actionName !== null) {
      actionId = actionIdOf(input.actionsOf(project.id), dto.actionName);
      if (actionId === null) {
        dto.actionMissing = true;
        warnings.push({ code: 'action_missing', key: member.key });
      }
    }
    dto.actionId = actionId;
    kept.set(member.key, { project, actionId });
  }

  const edges = accepted.filter(
    (edge) => kept.has(edge.memberId) && kept.has(edge.dependsOnMemberId),
  );
  const conditionOf = new Map(
    file.dependencies.map((edge) => [`${edge.member}\u0000${edge.dependsOn}`, edge.condition]),
  );
  const unsettled = issues.some(
    (issue) => issue.code.startsWith('project_') || issue.code === 'resolution_invalid',
  );
  if (kept.size === 0 && !unsettled) issues.push({ code: 'no_members' });
  const report: WorkspaceImportReportDto = {
    canApply: issues.length === 0,
    name,
    members,
    dependencyCount: edges.length,
    issues,
    warnings,
  };
  if (issues.length > 0) return { report, create: null };

  // Fresh ids: edges of the call name the members that are being created.
  const idOf = new Map([...kept.keys()].map((key) => [key, randomUUID()]));
  const graph: ReplaceWorkspaceGraphInput = {
    members: file.members
      .filter((member) => kept.has(member.key))
      .map((member) => {
        const target = kept.get(member.key) as { project: ProjectRecord; actionId: string | null };
        return {
          id: idOf.get(member.key) as string,
          projectId: target.project.id,
          actionId: target.actionId,
          ...(member.role === undefined ? {} : { role: member.role }),
          ...(member.readiness === undefined ? {} : { readiness: member.readiness }),
          ...(member.label === undefined ? {} : { label: member.label }),
          ...(member.timeoutMs === undefined ? {} : { timeoutMs: member.timeoutMs }),
          ...(member.retry === undefined ? {} : { retry: member.retry }),
          ...(member.onError === undefined ? {} : { onError: member.onError }),
          ...(member.enabled === undefined ? {} : { enabled: member.enabled }),
          ...(member.position === undefined ? {} : { position: member.position }),
        };
      }),
    dependencies: edges.map((edge) => {
      const condition = conditionOf.get(`${edge.memberId}\u0000${edge.dependsOnMemberId}`);
      return {
        memberId: idOf.get(edge.memberId) as string,
        dependsOnMemberId: idOf.get(edge.dependsOnMemberId) as string,
        ...(condition === undefined ? {} : { condition }),
      };
    }),
  };
  return {
    report,
    create: {
      name,
      description: file.workspace.description ?? '',
      maxConcurrency: file.workspace.maxConcurrency ?? null,
      failurePolicy: file.workspace.failurePolicy ?? 'continue',
      graph,
    },
  };
}
