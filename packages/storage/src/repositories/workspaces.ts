import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { validateWorkspaceGraph, type WorkspaceGraph } from '@dwp/core';

export type WorkspaceMemberReadiness = 'running' | 'succeeded';

export interface WorkspaceRecord {
  id: string;
  name: string;
  description: string;
  sharedEnvProfileId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceMemberRecord {
  id: string;
  workspaceId: string;
  projectId: string;
  /** The action that starts this member; null until chosen. */
  actionId: string | null;
  role: string;
  /** When dependents may start: the member is `running` (service) or `succeeded` (one-shot). */
  readiness: WorkspaceMemberReadiness;
  envOverrides: Record<string, string>;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceDependencyRecord {
  workspaceId: string;
  memberId: string;
  dependsOnMemberId: string;
}

export interface WorkspaceDetailRecord {
  workspace: WorkspaceRecord;
  members: WorkspaceMemberRecord[];
  dependencies: WorkspaceDependencyRecord[];
}

export interface CreateWorkspaceInput {
  name: string;
  description?: string;
  sharedEnvProfileId?: string | null;
}

export type UpdateWorkspaceInput = Partial<CreateWorkspaceInput>;

export interface WorkspaceMemberInput {
  /**
   * Existing member id to keep, or the id a new member should get so edges in the same call can
   * name it. Omitted: a fresh id (such a member cannot take part in an edge of this call).
   */
  id?: string;
  projectId: string;
  actionId?: string | null;
  role?: string;
  readiness?: WorkspaceMemberReadiness;
  envOverrides?: Record<string, string>;
}

export type UpdateWorkspaceMemberInput = Partial<Omit<WorkspaceMemberInput, 'id' | 'projectId'>>;

export interface ReplaceWorkspaceGraphInput {
  /** The complete member list in display order; members left out are removed. */
  members: readonly WorkspaceMemberInput[];
  /** The complete dependency list; edges left out are removed. */
  dependencies: readonly { memberId: string; dependsOnMemberId: string }[];
}

export class WorkspaceNotFoundError extends Error {
  constructor(workspaceId: string) {
    super(`Workspace not found: ${workspaceId}`);
    this.name = 'WorkspaceNotFoundError';
  }
}

export class WorkspaceMemberNotFoundError extends Error {
  constructor(memberId: string) {
    super(`Workspace member not found: ${memberId}`);
    this.name = 'WorkspaceMemberNotFoundError';
  }
}

export class WorkspaceNameConflictError extends Error {
  constructor(name: string) {
    super(`A workspace named "${name}" already exists.`);
    this.name = 'WorkspaceNameConflictError';
  }
}

/** A member names a project that does not exist, or an action that is not the project's own. */
export class WorkspaceReferenceError extends Error {
  readonly projectId: string;
  readonly actionId: string | null;

  constructor(message: string, projectId: string, actionId: string | null) {
    super(message);
    this.name = 'WorkspaceReferenceError';
    this.projectId = projectId;
    this.actionId = actionId;
  }
}

/** The same project+action is already a member of this workspace. */
export class WorkspaceMemberConflictError extends Error {
  constructor(projectId: string) {
    super(`Project ${projectId} is already a member of this workspace with the same action.`);
    this.name = 'WorkspaceMemberConflictError';
  }
}

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid workspace database row.');
  }
  return value as Row;
}

function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') throw new TypeError(`Workspace row: ${key} must be text.`);
  return value;
}

function nullableText(row: Row, key: string): string | null {
  return row[key] === null ? null : text(row, key);
}

function integer(row: Row, key: string): number {
  const value = row[key];
  if (typeof value !== 'number') throw new TypeError(`Workspace row: ${key} must be a number.`);
  return value;
}

function mapWorkspace(value: unknown): WorkspaceRecord {
  const row = asRow(value);
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    description: text(row, 'description'),
    sharedEnvProfileId: nullableText(row, 'shared_env_profile_id'),
    createdAt: integer(row, 'created_at'),
    updatedAt: integer(row, 'updated_at'),
  };
}

function parseOverrides(json: string): Record<string, string> {
  const parsed: unknown = JSON.parse(json);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(parsed)) {
    if (typeof entry === 'string') result[key] = entry;
  }
  return result;
}

function mapMember(value: unknown): WorkspaceMemberRecord {
  const row = asRow(value);
  const readiness = text(row, 'readiness');
  if (readiness !== 'running' && readiness !== 'succeeded') {
    throw new TypeError('Workspace row: unknown readiness.');
  }
  return {
    id: text(row, 'id'),
    workspaceId: text(row, 'workspace_id'),
    projectId: text(row, 'project_id'),
    actionId: nullableText(row, 'action_id'),
    role: text(row, 'role'),
    readiness,
    envOverrides: parseOverrides(text(row, 'env_override_json')),
    sortOrder: integer(row, 'sort_order'),
    createdAt: integer(row, 'created_at'),
    updatedAt: integer(row, 'updated_at'),
  };
}

function mapDependency(value: unknown): WorkspaceDependencyRecord {
  const row = asRow(value);
  return {
    workspaceId: text(row, 'workspace_id'),
    memberId: text(row, 'member_id'),
    dependsOnMemberId: text(row, 'depends_on_member_id'),
  };
}

function isConstraint(error: unknown, pattern: RegExp): boolean {
  return error instanceof Error && pattern.test(error.message);
}

const MEMBER_ORDER = 'ORDER BY sort_order, created_at, id';

export class WorkspacesRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  // --- workspaces ----------------------------------------------------------------------------

  createWorkspace(input: CreateWorkspaceInput): WorkspaceRecord {
    const id = randomUUID();
    const now = Date.now();
    try {
      this.database
        .prepare(
          `INSERT INTO workspaces (id, name, description, shared_env_profile_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.name.trim(),
          input.description ?? '',
          input.sharedEnvProfileId ?? null,
          now,
          now,
        );
    } catch (error) {
      if (isConstraint(error, /UNIQUE constraint failed: workspaces\.name/i)) {
        throw new WorkspaceNameConflictError(input.name.trim());
      }
      throw error;
    }
    return this.requireWorkspace(id);
  }

  getWorkspace(id: string): WorkspaceRecord | null {
    const row = this.database.prepare('SELECT * FROM workspaces WHERE id = ?').get(id);
    return row === undefined ? null : mapWorkspace(row);
  }

  listWorkspaces(): WorkspaceRecord[] {
    return this.database
      .prepare('SELECT * FROM workspaces ORDER BY name COLLATE NOCASE, id')
      .all()
      .map(mapWorkspace);
  }

  updateWorkspace(id: string, update: UpdateWorkspaceInput): WorkspaceRecord {
    const current = this.requireWorkspace(id);
    const name = (update.name ?? current.name).trim();
    try {
      this.database
        .prepare(
          `UPDATE workspaces SET name = ?, description = ?, shared_env_profile_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          name,
          update.description ?? current.description,
          update.sharedEnvProfileId === undefined
            ? current.sharedEnvProfileId
            : update.sharedEnvProfileId,
          Date.now(),
          id,
        );
    } catch (error) {
      if (isConstraint(error, /UNIQUE constraint failed: workspaces\.name/i)) {
        throw new WorkspaceNameConflictError(name);
      }
      throw error;
    }
    return this.requireWorkspace(id);
  }

  /** Removes the workspace with its members and dependencies; nothing outside it is touched. */
  deleteWorkspace(id: string): boolean {
    return this.database.prepare('DELETE FROM workspaces WHERE id = ?').run(id).changes > 0;
  }

  // --- members -------------------------------------------------------------------------------

  getMember(id: string): WorkspaceMemberRecord | null {
    const row = this.database.prepare('SELECT * FROM workspace_members WHERE id = ?').get(id);
    return row === undefined ? null : mapMember(row);
  }

  listMembers(workspaceId: string): WorkspaceMemberRecord[] {
    return this.database
      .prepare(`SELECT * FROM workspace_members WHERE workspace_id = ? ${MEMBER_ORDER}`)
      .all(workspaceId)
      .map(mapMember);
  }

  addMember(workspaceId: string, input: WorkspaceMemberInput): WorkspaceMemberRecord {
    this.requireWorkspace(workspaceId);
    return this.transaction(() => {
      const last = this.database
        .prepare(
          'SELECT max(sort_order) AS max_order FROM workspace_members WHERE workspace_id = ?',
        )
        .get(workspaceId);
      const maxOrder = asRow(last).max_order;
      const sortOrder = typeof maxOrder === 'number' ? maxOrder + 1 : 0;
      return this.insertMember(workspaceId, input, sortOrder);
    });
  }

  updateMember(memberId: string, update: UpdateWorkspaceMemberInput): WorkspaceMemberRecord {
    const current = this.getMember(memberId);
    if (!current) throw new WorkspaceMemberNotFoundError(memberId);
    const actionId = update.actionId === undefined ? current.actionId : update.actionId;
    this.assertActionBelongsToProject(current.projectId, actionId);
    try {
      this.database
        .prepare(
          `UPDATE workspace_members
           SET action_id = ?, role = ?, readiness = ?, env_override_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          actionId,
          update.role ?? current.role,
          update.readiness ?? current.readiness,
          JSON.stringify(update.envOverrides ?? current.envOverrides),
          Date.now(),
          memberId,
        );
    } catch (error) {
      if (isConstraint(error, /UNIQUE constraint failed/i)) {
        throw new WorkspaceMemberConflictError(current.projectId);
      }
      throw error;
    }
    const updated = this.getMember(memberId);
    if (!updated) throw new WorkspaceMemberNotFoundError(memberId);
    return updated;
  }

  /** Removes a member and every dependency edge it takes part in. */
  removeMember(memberId: string): boolean {
    return (
      this.database.prepare('DELETE FROM workspace_members WHERE id = ?').run(memberId).changes > 0
    );
  }

  // --- dependencies --------------------------------------------------------------------------

  listDependencies(workspaceId: string): WorkspaceDependencyRecord[] {
    return this.database
      .prepare(
        `SELECT d.* FROM workspace_dependencies d
         JOIN workspace_members m ON m.id = d.member_id
         WHERE d.workspace_id = ?
         ORDER BY m.sort_order, m.created_at, d.member_id, d.depends_on_member_id`,
      )
      .all(workspaceId)
      .map(mapDependency);
  }

  /** The workspace as the graph the core module reasons about. */
  getGraph(workspaceId: string): WorkspaceGraph {
    return {
      members: this.listMembers(workspaceId).map((member) => member.id),
      dependencies: this.listDependencies(workspaceId).map((dependency) => ({
        memberId: dependency.memberId,
        dependsOnMemberId: dependency.dependsOnMemberId,
      })),
    };
  }

  getDetail(workspaceId: string): WorkspaceDetailRecord | null {
    const workspace = this.getWorkspace(workspaceId);
    if (!workspace) return null;
    return {
      workspace,
      members: this.listMembers(workspaceId),
      dependencies: this.listDependencies(workspaceId),
    };
  }

  /** Adds one edge; the resulting graph must stay valid (acyclic, no self reference). */
  addDependency(
    workspaceId: string,
    memberId: string,
    dependsOnMemberId: string,
  ): WorkspaceDependencyRecord {
    this.requireWorkspace(workspaceId);
    return this.transaction(() => {
      const graph = this.getGraph(workspaceId);
      const exists = graph.dependencies.some(
        (edge) => edge.memberId === memberId && edge.dependsOnMemberId === dependsOnMemberId,
      );
      if (!exists) {
        validateWorkspaceGraph({
          members: graph.members,
          dependencies: [...graph.dependencies, { memberId, dependsOnMemberId }],
        });
        this.database
          .prepare(
            `INSERT INTO workspace_dependencies (workspace_id, member_id, depends_on_member_id)
             VALUES (?, ?, ?)`,
          )
          .run(workspaceId, memberId, dependsOnMemberId);
      }
      return { workspaceId, memberId, dependsOnMemberId };
    });
  }

  removeDependency(workspaceId: string, memberId: string, dependsOnMemberId: string): boolean {
    return (
      this.database
        .prepare(
          `DELETE FROM workspace_dependencies
           WHERE workspace_id = ? AND member_id = ? AND depends_on_member_id = ?`,
        )
        .run(workspaceId, memberId, dependsOnMemberId).changes > 0
    );
  }

  /**
   * Replaces all members and dependencies in ONE transaction. The new graph is validated with the
   * core rules (members of this workspace only, no self reference, acyclic) before anything is
   * written; on any failure the previous graph is left untouched.
   */
  replaceGraph(workspaceId: string, input: ReplaceWorkspaceGraphInput): WorkspaceDetailRecord {
    this.requireWorkspace(workspaceId);
    const members = input.members.map((member) => ({ ...member, id: member.id ?? randomUUID() }));
    validateWorkspaceGraph({
      members: members.map((member) => member.id),
      dependencies: input.dependencies,
    });

    return this.transaction(() => {
      const existing = new Map(this.listMembers(workspaceId).map((member) => [member.id, member]));
      const keep = new Set(members.map((member) => member.id));
      for (const id of existing.keys()) {
        if (!keep.has(id)) this.removeMember(id);
      }
      // Edges are rebuilt from scratch; the member rows they hang on are updated or created.
      this.database
        .prepare('DELETE FROM workspace_dependencies WHERE workspace_id = ?')
        .run(workspaceId);
      // Two passes so swapping actions between members cannot trip the target uniqueness.
      for (const member of members) {
        if (existing.has(member.id)) {
          this.database
            .prepare('UPDATE workspace_members SET action_id = NULL WHERE id = ?')
            .run(member.id);
        }
      }
      members.forEach((member, index) => {
        const current = existing.get(member.id);
        if (current) {
          this.assertActionBelongsToProject(current.projectId, member.actionId ?? null);
          if (member.projectId !== current.projectId) {
            throw new WorkspaceReferenceError(
              `Member ${member.id} cannot move to another project.`,
              member.projectId,
              member.actionId ?? null,
            );
          }
          this.writeExistingMember(current, member, index);
        } else {
          this.insertMember(workspaceId, member, index);
        }
      });
      const insert = this.database.prepare(
        `INSERT INTO workspace_dependencies (workspace_id, member_id, depends_on_member_id)
         VALUES (?, ?, ?)`,
      );
      for (const edge of input.dependencies) {
        insert.run(workspaceId, edge.memberId, edge.dependsOnMemberId);
      }
      this.database
        .prepare('UPDATE workspaces SET updated_at = ? WHERE id = ?')
        .run(Date.now(), workspaceId);
      const detail = this.getDetail(workspaceId);
      if (!detail) throw new WorkspaceNotFoundError(workspaceId);
      return detail;
    });
  }

  // --- internals -----------------------------------------------------------------------------

  private writeExistingMember(
    current: WorkspaceMemberRecord,
    next: WorkspaceMemberInput,
    sortOrder: number,
  ): void {
    try {
      this.database
        .prepare(
          `UPDATE workspace_members
           SET action_id = ?, role = ?, readiness = ?, env_override_json = ?, sort_order = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          next.actionId ?? null,
          next.role ?? current.role,
          next.readiness ?? current.readiness,
          JSON.stringify(next.envOverrides ?? current.envOverrides),
          sortOrder,
          Date.now(),
          current.id,
        );
    } catch (error) {
      if (isConstraint(error, /UNIQUE constraint failed/i)) {
        throw new WorkspaceMemberConflictError(current.projectId);
      }
      throw error;
    }
  }

  private insertMember(
    workspaceId: string,
    input: WorkspaceMemberInput,
    sortOrder: number,
  ): WorkspaceMemberRecord {
    const id = input.id ?? randomUUID();
    const actionId = input.actionId ?? null;
    const project = this.database
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(input.projectId);
    if (project === undefined) {
      throw new WorkspaceReferenceError(
        `Project not found: ${input.projectId}`,
        input.projectId,
        actionId,
      );
    }
    this.assertActionBelongsToProject(input.projectId, actionId);
    const now = Date.now();
    try {
      this.database
        .prepare(
          `INSERT INTO workspace_members
             (id, workspace_id, project_id, action_id, role, readiness, env_override_json,
              sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          workspaceId,
          input.projectId,
          actionId,
          input.role ?? 'service',
          input.readiness ?? 'running',
          JSON.stringify(input.envOverrides ?? {}),
          sortOrder,
          now,
          now,
        );
    } catch (error) {
      if (isConstraint(error, /UNIQUE constraint failed: workspace_members\.id/i)) {
        throw new WorkspaceMemberConflictError(input.projectId);
      }
      if (isConstraint(error, /UNIQUE constraint failed/i)) {
        throw new WorkspaceMemberConflictError(input.projectId);
      }
      throw error;
    }
    const created = this.getMember(id);
    if (!created) throw new WorkspaceMemberNotFoundError(id);
    return created;
  }

  private assertActionBelongsToProject(projectId: string, actionId: string | null): void {
    if (actionId === null) return;
    const row = this.database.prepare('SELECT project_id FROM actions WHERE id = ?').get(actionId);
    if (row === undefined || asRow(row).project_id !== projectId) {
      throw new WorkspaceReferenceError(
        `Action ${actionId} does not belong to project ${projectId}.`,
        projectId,
        actionId,
      );
    }
  }

  private requireWorkspace(id: string): WorkspaceRecord {
    const workspace = this.getWorkspace(id);
    if (!workspace) throw new WorkspaceNotFoundError(id);
    return workspace;
  }

  /** Runs `work` in a transaction; a transaction already open on the connection is joined. */
  private transaction<T>(work: () => T): T {
    if (this.database.isTransaction) return work();
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.database.exec('ROLLBACK');
      } catch {
        // keep the original failure
      }
      throw error;
    }
  }
}
