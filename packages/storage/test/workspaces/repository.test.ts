import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DependencyCycleError, SelfDependencyError, UnknownMemberError } from '@dwp/core';
import { openDatabase } from '../../src/database';
import { ExecutionsRepository } from '../../src/repositories/executions';
import { ProjectsRepository } from '../../src/repositories/projects';
import {
  WorkspaceGraphStaleError,
  WorkspaceMemberConflictError,
  WorkspaceNameConflictError,
  WorkspaceNotFoundError,
  WorkspaceReferenceError,
  WorkspacesRepository,
} from '../../src/repositories/workspaces';

describe('WorkspacesRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let workspaces: WorkspacesRepository;
  const projectIds: string[] = [];
  const actionIds: string[] = [];

  beforeEach(() => {
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    workspaces = new WorkspacesRepository(database);
    projectIds.length = 0;
    actionIds.length = 0;
    for (const name of ['db', 'api', 'web']) {
      const project = projects.createProject({ name, path: `/work/${name}` });
      projectIds.push(project.id);
      actionIds.push(
        projects.createAction({
          projectId: project.id,
          category: 'run',
          name: 'Run',
          executable: 'node',
          workingDirectory: `/work/${name}`,
        }).id,
      );
    }
  });
  afterEach(() => database.close());

  const stack = () => {
    const workspace = workspaces.createWorkspace({ name: 'Stack', description: 'all three' });
    const [db, api, web] = [0, 1, 2].map((index) =>
      workspaces.addMember(workspace.id, {
        projectId: projectIds[index] as string,
        actionId: actionIds[index] as string,
      }),
    );
    return { workspace, db: db!, api: api!, web: web! };
  };

  it('creates, reads, lists, updates and deletes workspaces; names are unique ignoring case', () => {
    const created = workspaces.createWorkspace({ name: '  Backend  ', description: 'd' });
    expect(created).toMatchObject({ name: 'Backend', description: 'd', sharedEnvProfileId: null });
    expect(workspaces.getWorkspace(created.id)).toEqual(created);
    expect(() => workspaces.createWorkspace({ name: 'backend' })).toThrow(
      WorkspaceNameConflictError,
    );

    workspaces.createWorkspace({ name: 'Alpha' });
    expect(workspaces.listWorkspaces().map((w) => w.name)).toEqual(['Alpha', 'Backend']);

    const updated = workspaces.updateWorkspace(created.id, { description: 'new' });
    expect(updated).toMatchObject({ name: 'Backend', description: 'new' });
    expect(() => workspaces.updateWorkspace(created.id, { name: 'ALPHA' })).toThrow(
      WorkspaceNameConflictError,
    );
    expect(() => workspaces.updateWorkspace('missing', { name: 'x' })).toThrow(
      WorkspaceNotFoundError,
    );

    expect(workspaces.deleteWorkspace(created.id)).toBe(true);
    expect(workspaces.deleteWorkspace(created.id)).toBe(false);
    expect(workspaces.getWorkspace(created.id)).toBeNull();
  });

  it('adds members in order, validates project and action, and rejects duplicates', () => {
    const { workspace, db, api } = stack();
    expect(workspaces.listMembers(workspace.id).map((m) => m.projectId)).toEqual(projectIds);
    expect(db).toMatchObject({ role: 'service', readiness: 'running', envOverrides: {} });

    expect(() => workspaces.addMember(workspace.id, { projectId: 'missing-project' })).toThrow(
      WorkspaceReferenceError,
    );
    // action of another project
    expect(() =>
      workspaces.addMember(workspace.id, {
        projectId: projectIds[0] as string,
        actionId: actionIds[1] as string,
      }),
    ).toThrow(WorkspaceReferenceError);
    expect(() =>
      workspaces.addMember(workspace.id, {
        projectId: projectIds[1] as string,
        actionId: actionIds[1] as string,
      }),
    ).toThrow(WorkspaceMemberConflictError);

    const updated = workspaces.updateMember(api.id, {
      readiness: 'succeeded',
      role: 'task',
      envOverrides: { PORT: '4000' },
      actionId: null,
    });
    expect(updated).toMatchObject({
      readiness: 'succeeded',
      role: 'task',
      envOverrides: { PORT: '4000' },
      actionId: null,
    });
  });

  it('keeps members of the same project with different actions', () => {
    const workspace = workspaces.createWorkspace({ name: 'Two' });
    const second = projects.createAction({
      projectId: projectIds[0] as string,
      category: 'run',
      name: 'Worker',
      executable: 'node',
      workingDirectory: '/work/db',
    });
    workspaces.addMember(workspace.id, {
      projectId: projectIds[0] as string,
      actionId: actionIds[0] as string,
    });
    workspaces.addMember(workspace.id, { projectId: projectIds[0] as string, actionId: second.id });
    expect(workspaces.listMembers(workspace.id)).toHaveLength(2);
  });

  it('adds and removes dependencies, refusing cycles, self reference and outsiders', () => {
    const { workspace, db, api, web } = stack();
    workspaces.addDependency(workspace.id, api.id, db.id);
    workspaces.addDependency(workspace.id, web.id, api.id);
    // adding the same edge twice is a no-op
    workspaces.addDependency(workspace.id, web.id, api.id);
    expect(workspaces.listDependencies(workspace.id)).toHaveLength(2);

    expect(() => workspaces.addDependency(workspace.id, db.id, web.id)).toThrow(
      DependencyCycleError,
    );
    expect(() => workspaces.addDependency(workspace.id, db.id, db.id)).toThrow(SelfDependencyError);
    expect(() => workspaces.addDependency(workspace.id, db.id, 'outsider')).toThrow(
      UnknownMemberError,
    );
    expect(workspaces.listDependencies(workspace.id)).toHaveLength(2);

    expect(workspaces.removeDependency(workspace.id, web.id, api.id)).toBe(true);
    expect(workspaces.removeDependency(workspace.id, web.id, api.id)).toBe(false);
  });

  it('refuses a dependency across workspaces at the database level', () => {
    const one = stack();
    const other = workspaces.createWorkspace({ name: 'Other' });
    const foreign = workspaces.addMember(other.id, { projectId: projectIds[0] as string });
    expect(() =>
      database
        .prepare(
          'INSERT INTO workspace_dependencies (workspace_id, member_id, depends_on_member_id) VALUES (?, ?, ?)',
        )
        .run(one.workspace.id, one.api.id, foreign.id),
    ).toThrow(/FOREIGN KEY/i);
    expect(() =>
      database
        .prepare(
          'INSERT INTO workspace_dependencies (workspace_id, member_id, depends_on_member_id) VALUES (?, ?, ?)',
        )
        .run(one.workspace.id, one.api.id, one.api.id),
    ).toThrow(/CHECK|constraint/i);
  });

  it('removing a member removes its edges only', () => {
    const { workspace, db, api, web } = stack();
    workspaces.addDependency(workspace.id, api.id, db.id);
    workspaces.addDependency(workspace.id, web.id, api.id);
    expect(workspaces.removeMember(api.id)).toBe(true);
    expect(workspaces.listDependencies(workspace.id)).toEqual([]);
    expect(workspaces.listMembers(workspace.id).map((m) => m.id)).toEqual([db.id, web.id]);
  });

  it('replaceGraph swaps members and edges atomically and keeps ids of kept members', () => {
    const { workspace, db, api } = stack();
    workspaces.addDependency(workspace.id, api.id, db.id);

    const detail = workspaces.replaceGraph(workspace.id, {
      members: [
        { id: 'new-web', projectId: projectIds[2] as string, actionId: actionIds[2] as string },
        { id: api.id, projectId: projectIds[1] as string, actionId: actionIds[1] as string },
      ],
      dependencies: [{ memberId: 'new-web', dependsOnMemberId: api.id }],
    });
    expect(detail.members.map((m) => m.id)).toEqual(['new-web', api.id]);
    expect(detail.members.map((m) => m.sortOrder)).toEqual([0, 1]);
    expect(detail.dependencies).toEqual([
      {
        workspaceId: workspace.id,
        memberId: 'new-web',
        dependsOnMemberId: api.id,
        condition: 'on_ready',
      },
    ]);
    expect(workspaces.getMember(db.id)).toBeNull();
    expect(workspaces.getGraph(workspace.id)).toEqual({
      members: ['new-web', api.id],
      dependencies: [{ memberId: 'new-web', dependsOnMemberId: api.id, condition: 'on_ready' }],
    });
  });

  it('replaceGraph rejects an invalid graph and leaves the previous one untouched', () => {
    const { workspace, db, api, web } = stack();
    workspaces.addDependency(workspace.id, api.id, db.id);
    const before = workspaces.getDetail(workspace.id);

    const cyclic = {
      members: [
        { id: db.id, projectId: projectIds[0] as string },
        { id: api.id, projectId: projectIds[1] as string },
      ],
      dependencies: [
        { memberId: api.id, dependsOnMemberId: db.id },
        { memberId: db.id, dependsOnMemberId: api.id },
      ],
    };
    expect(() => workspaces.replaceGraph(workspace.id, cyclic)).toThrow(DependencyCycleError);
    expect(() =>
      workspaces.replaceGraph(workspace.id, {
        members: [{ id: db.id, projectId: projectIds[0] as string }],
        dependencies: [{ memberId: db.id, dependsOnMemberId: web.id }],
      }),
    ).toThrow(UnknownMemberError);
    // fails after writes started: unknown project on the second member
    expect(() =>
      workspaces.replaceGraph(workspace.id, {
        members: [{ id: db.id, projectId: projectIds[0] as string }, { projectId: 'ghost' }],
        dependencies: [],
      }),
    ).toThrow(WorkspaceReferenceError);

    expect(workspaces.getDetail(workspace.id)).toEqual(before);
    expect(database.isTransaction).toBe(false);
  });

  it('replaceGraph can swap actions between members of one project', () => {
    const workspace = workspaces.createWorkspace({ name: 'Swap' });
    const other = projects.createAction({
      projectId: projectIds[0] as string,
      category: 'run',
      name: 'Other',
      executable: 'node',
      workingDirectory: '/work/db',
    });
    const first = workspaces.addMember(workspace.id, {
      projectId: projectIds[0] as string,
      actionId: actionIds[0] as string,
    });
    const second = workspaces.addMember(workspace.id, {
      projectId: projectIds[0] as string,
      actionId: other.id,
    });
    const detail = workspaces.replaceGraph(workspace.id, {
      members: [
        { id: first.id, projectId: projectIds[0] as string, actionId: other.id },
        { id: second.id, projectId: projectIds[0] as string, actionId: actionIds[0] as string },
      ],
      dependencies: [],
    });
    expect(detail.members.map((m) => m.actionId)).toEqual([other.id, actionIds[0]]);
  });

  it('deleting a workspace keeps projects, actions and execution history', () => {
    const { workspace, db, api } = stack();
    workspaces.addDependency(workspace.id, api.id, db.id);
    const executions = new ExecutionsRepository(database);
    const execution = executions.createExecution({
      projectId: projectIds[0] as string,
      actionId: actionIds[0] as string,
      actionName: 'Run',
      command: { executable: 'node', args: [], cwd: '/work/db', useShell: false },
    });

    expect(workspaces.deleteWorkspace(workspace.id)).toBe(true);

    expect(workspaces.listMembers(workspace.id)).toEqual([]);
    expect(workspaces.listDependencies(workspace.id)).toEqual([]);
    expect(projects.listProjects()).toHaveLength(3);
    expect(projects.getAction(actionIds[0] as string)).not.toBeNull();
    expect(executions.getExecution(execution.id)).not.toBeNull();
  });

  it('deleting a project removes its memberships; deleting an action unsets it', () => {
    const { workspace, db, api } = stack();
    workspaces.addDependency(workspace.id, api.id, db.id);
    projects.deleteAction(actionIds[0] as string);
    expect(workspaces.getMember(db.id)).toMatchObject({ actionId: null });

    projects.deleteProject(projectIds[1] as string);
    expect(workspaces.getMember(api.id)).toBeNull();
    expect(workspaces.listDependencies(workspace.id)).toEqual([]);
  });

  it('deleting a workspace removes its scoped environment profile', () => {
    const { workspace } = stack();
    database
      .prepare(
        `INSERT INTO env_profiles (id, name, scope, scope_id, created_at, updated_at)
         VALUES ('p1', 'ws', 'workspace', ?, 1, 1)`,
      )
      .run(workspace.id);
    workspaces.deleteWorkspace(workspace.id);
    expect(database.prepare('SELECT id FROM env_profiles WHERE id = ?').get('p1')).toBeUndefined();
  });

  describe('DAG fields (docs/design/15-workspace-dag.md)', () => {
    it('starts with the legacy defaults and revision 0', () => {
      const { workspace, db, api } = stack();
      expect(workspace).toMatchObject({
        maxConcurrency: null,
        failurePolicy: 'continue',
        graphRevision: 0,
      });
      expect(db).toMatchObject({
        label: null,
        timeoutMs: null,
        retry: null,
        onError: 'fail',
        enabled: true,
        position: null,
      });
      expect(workspaces.addDependency(workspace.id, api.id, db.id)).toMatchObject({
        condition: 'on_ready',
      });
    });

    it('raises the revision on every graph change and on settings, not on a name change', () => {
      const { workspace, db, api } = stack();
      const revision = () => workspaces.getWorkspace(workspace.id)?.graphRevision as number;
      const start = revision();
      expect(start).toBe(3); // three addMember calls

      workspaces.addDependency(workspace.id, api.id, db.id);
      expect(revision()).toBe(start + 1);
      workspaces.setDependencyCondition(workspace.id, api.id, db.id, 'on_success');
      expect(revision()).toBe(start + 2);
      workspaces.updateMember(api.id, { enabled: false });
      expect(revision()).toBe(start + 3);
      workspaces.updateWorkspace(workspace.id, { maxConcurrency: 2 });
      expect(revision()).toBe(start + 4);
      workspaces.updateWorkspace(workspace.id, { description: 'only text' });
      expect(revision()).toBe(start + 4);
      workspaces.removeDependency(workspace.id, api.id, db.id);
      expect(revision()).toBe(start + 5);
    });

    it('stores edge conditions and node policy, and clears them with null', () => {
      const { workspace, db, api } = stack();
      workspaces.addDependency(workspace.id, api.id, db.id, 'on_complete');
      expect(workspaces.getGraph(workspace.id).dependencies).toEqual([
        { memberId: api.id, dependsOnMemberId: db.id, condition: 'on_complete' },
      ]);
      expect(
        workspaces.setDependencyCondition(workspace.id, db.id, api.id, 'on_failure'),
      ).toBeNull();

      const retry = { maxAttempts: 3, backoff: { kind: 'fixed' as const, delayMs: 500 } };
      workspaces.updateMember(api.id, {
        label: 'API',
        timeoutMs: 30_000,
        retry,
        onError: 'continue',
        position: { x: 12.5, y: -3 },
      });
      expect(workspaces.getMember(api.id)).toMatchObject({
        label: 'API',
        timeoutMs: 30_000,
        retry,
        onError: 'continue',
        position: { x: 12.5, y: -3 },
      });
      workspaces.updateMember(api.id, { label: null, retry: null, position: null });
      expect(workspaces.getMember(api.id)).toMatchObject({
        label: null,
        timeoutMs: 30_000,
        retry: null,
        position: null,
      });
    });

    it('replaceGraph refuses a stale baseRevision and accepts the current one', () => {
      const { workspace, db, api } = stack();
      const revision = workspaces.getWorkspace(workspace.id)?.graphRevision as number;
      const members = [
        { id: db.id, projectId: projectIds[0] as string },
        { id: api.id, projectId: projectIds[1] as string },
      ];
      const dependencies = [
        { memberId: api.id, dependsOnMemberId: db.id, condition: 'on_success' as const },
      ];

      expect(() =>
        workspaces.replaceGraph(workspace.id, {
          members,
          dependencies,
          baseRevision: revision - 1,
        }),
      ).toThrow(WorkspaceGraphStaleError);
      expect(workspaces.listMembers(workspace.id)).toHaveLength(3);

      const saved = workspaces.replaceGraph(workspace.id, {
        members,
        dependencies,
        settings: { maxConcurrency: 4, failurePolicy: 'fail_fast' },
        baseRevision: revision,
      });
      expect(saved.workspace).toMatchObject({
        maxConcurrency: 4,
        failurePolicy: 'fail_fast',
        graphRevision: revision + 1,
      });
      expect(saved.dependencies).toMatchObject([{ condition: 'on_success' }]);
    });

    it('rejects a cycle regardless of the edge conditions', () => {
      const { workspace, db, api } = stack();
      workspaces.addDependency(workspace.id, api.id, db.id, 'on_complete');
      expect(() => workspaces.addDependency(workspace.id, db.id, api.id, 'on_failure')).toThrow(
        DependencyCycleError,
      );
    });
  });
});
