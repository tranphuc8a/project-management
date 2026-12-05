import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  WORKSPACE_EXPORT_FORMAT,
  WORKSPACE_EXPORT_VERSION,
  WorkspaceExportFileSchema,
  type WorkspaceExportFile,
} from '@dwp/contracts';
import {
  openDatabase,
  ProjectsRepository,
  WorkspaceMemberNotFoundError,
  WorkspacesRepository,
  type ExecutionListOptions,
  type ExecutionRecord,
} from '@dwp/storage';
import { normalizePath } from '../../src/workspaces/portable';
import { WorkspacesService, type WorkspaceExecutionPort } from '../../src/workspaces';

describe('workspace plan, export and import', () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let repository: WorkspacesRepository;
  let service: WorkspacesService;
  let durations: Map<string, number[]>;
  let listCalls: ExecutionListOptions[];

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-portable-'));
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    repository = new WorkspacesRepository(database);
    durations = new Map();
    listCalls = [];
    const port: WorkspaceExecutionPort = {
      startAction: () => {
        throw new Error('a dry run must never start anything');
      },
      cancel: () => Promise.reject(new Error('unused')),
      get: () => null,
      list: (options = {}) => {
        listCalls.push(options);
        return (durations.get(options.actionId ?? '') ?? []).map(
          (durationMs) => ({ state: 'succeeded', durationMs }) as unknown as ExecutionRecord,
        );
      },
    };
    service = new WorkspacesService({ repository, projects, executions: port });
  });

  afterEach(async () => {
    await service.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  async function unit(name: string, withAction = true) {
    const path = join(directory, name);
    await mkdir(path, { recursive: true });
    const project = projects.createProject({ name, path });
    const action = withAction
      ? projects.createAction({
          projectId: project.id,
          category: 'run',
          name: `${name}-run`,
          executable: process.execPath,
          args: [],
          workingDirectory: path,
        })
      : null;
    return { project, action };
  }

  async function build() {
    const workspace = service.createWorkspace({
      name: 'stack',
      description: 'demo',
      maxConcurrency: 2,
      failurePolicy: 'fail_fast',
    });
    const db = await unit('db');
    const api = await unit('api');
    const web = await unit('web');
    const member = (u: Awaited<ReturnType<typeof unit>>, extra = {}) =>
      service.addMember(workspace.id, {
        projectId: u.project.id,
        actionId: u.action?.id ?? null,
        ...extra,
      });
    const mDb = member(db, { envOverrides: { SECRET: 'top-secret-value' }, label: 'Database' });
    const mApi = member(api, {
      retry: { maxAttempts: 3 },
      position: { x: 10, y: 20 },
    });
    const mWeb = member(web, { enabled: false });
    service.addDependency(workspace.id, mApi.id, mDb.id, 'on_success');
    service.addDependency(workspace.id, mWeb.id, mApi.id);
    return { workspace, db, api, web, mDb, mApi, mWeb };
  }

  describe('plan', () => {
    it('lists steps, waves and skipped nodes and starts nothing', async () => {
      const { workspace, mDb, mApi, mWeb } = await build();
      const plan = service.plan(workspace.id);
      expect(plan.operation).toBe('start');
      expect(plan.steps.map((step) => step.memberId)).toEqual([mDb.id, mApi.id]);
      expect(plan.waves).toEqual([[mDb.id], [mApi.id]]);
      expect(plan.skipped).toEqual([{ memberId: mWeb.id, reason: 'disabled' }]);
      expect(plan.maxConcurrency).toBe(2);
      expect(plan.failurePolicy).toBe('fail_fast');
      expect(plan.steps.find((step) => step.memberId === mApi.id)?.maxAttempts).toBe(3);
      expect(plan.estimatedMs).toBeNull();
      expect(plan.unknownEstimates).toBe(2);
    });

    it('estimates from the median of past succeeded executions, only when all are known', async () => {
      const { workspace, db, api } = await build();
      durations.set(db.action!.id, [900, 1100, 1000]);
      expect(service.plan(workspace.id).estimatedMs).toBeNull();
      durations.set(api.action!.id, [400]);
      const plan = service.plan(workspace.id);
      expect(plan.steps.map((step) => step.estimatedMs)).toEqual([1000, 400]);
      expect(plan.estimatedMs).toBe(1400);
      expect(plan.criticalPath).toHaveLength(2);
      expect(listCalls.every((call) => call.state === 'succeeded' && call.limit === 20)).toBe(true);
    });

    it('applies scope and concurrency overrides and rejects an unknown scope member', async () => {
      const { workspace, mDb, mApi } = await build();
      const scoped = service.plan(workspace.id, {
        scope: { memberIds: [mApi.id], withDependencies: true },
        maxConcurrency: 1,
      });
      expect(scoped.steps.map((step) => step.memberId)).toEqual([mDb.id, mApi.id]);
      expect(scoped.maxConcurrency).toBe(1);
      expect(() => service.plan(workspace.id, { scope: { memberIds: ['nope'] } })).toThrow(
        WorkspaceMemberNotFoundError,
      );
    });

    it('plans a stop with dependents first', async () => {
      const { workspace, mDb, mApi } = await build();
      const plan = service.plan(workspace.id, { operation: 'stop' });
      const order = plan.steps.map((step) => step.memberId);
      expect(order.indexOf(mApi.id)).toBeLessThan(order.indexOf(mDb.id));
      expect(plan.estimatedMs).toBeNull();
    });
  });

  describe('export', () => {
    it('writes configuration only: no history, no env values, no database ids', async () => {
      const { workspace, mDb, mApi, db } = await build();
      const file = service.exportWorkspace(workspace.id);
      const text = JSON.stringify(file);
      expect(file.format).toBe(WORKSPACE_EXPORT_FORMAT);
      expect(file.version).toBe(WORKSPACE_EXPORT_VERSION);
      expect(file.workspace).toMatchObject({
        name: 'stack',
        maxConcurrency: 2,
        failurePolicy: 'fail_fast',
      });
      expect(file.members.map((member) => member.key)).toEqual(['n1', 'n2', 'n3']);
      expect(text).not.toContain('top-secret-value');
      expect(text).not.toContain(mDb.id);
      expect(text).not.toContain(mApi.id);
      expect(text).not.toContain(workspace.id);
      expect(text).not.toContain(db.project.id);
      expect(file.members[0]).toMatchObject({
        project: { name: 'db', path: db.project.path },
        actionName: 'db-run',
        label: 'Database',
        envOverrideKeys: ['SECRET'],
      });
      expect(file.dependencies).toEqual([
        { member: 'n2', dependsOn: 'n1', condition: 'on_success' },
        { member: 'n3', dependsOn: 'n2', condition: 'on_ready' },
      ]);
      expect(WorkspaceExportFileSchema.safeParse(JSON.parse(text)).success).toBe(true);
    });
  });

  describe('import', () => {
    async function exported(): Promise<WorkspaceExportFile> {
      const { workspace } = await build();
      const file = service.exportWorkspace(workspace.id);
      service.deleteWorkspace(workspace.id);
      return JSON.parse(JSON.stringify(file)) as WorkspaceExportFile;
    }

    it('round-trips a graph into a new workspace, mapping projects by path', async () => {
      const file = await exported();
      const { report, created } = service.importWorkspace({ file });
      expect(report.canApply).toBe(true);
      expect(report.members.map((member) => member.match)).toEqual([
        'matched',
        'matched',
        'matched',
      ]);
      expect(report.warnings.map((warning) => warning.code)).toEqual(['env_overrides_dropped']);
      expect(created?.workspace).toMatchObject({
        name: 'stack',
        maxConcurrency: 2,
        failurePolicy: 'fail_fast',
      });
      expect(created?.members).toHaveLength(3);
      expect(created?.members[0]?.label).toBe('Database');
      expect(created?.members[0]?.envOverrides).toEqual({});
      expect(created?.members[1]?.retry).toEqual({ maxAttempts: 3 });
      expect(created?.members[2]?.enabled).toBe(false);
      expect(created?.dependencies.map((edge) => edge.condition).sort()).toEqual([
        'on_ready',
        'on_success',
      ]);
    });

    it('never overwrites: a taken name blocks apply and creates nothing', async () => {
      const file = await exported();
      service.createWorkspace({ name: 'stack' });
      const check = service.checkImport({ file });
      expect(check.report.canApply).toBe(false);
      expect(check.report.issues).toContainEqual({ code: 'name_conflict', name: 'stack' });
      expect(service.importWorkspace({ file }).created).toBeNull();
      expect(service.listWorkspaces()).toHaveLength(1);
      const renamed = service.importWorkspace({ file, name: 'stack (2)' });
      expect(renamed.created?.workspace.name).toBe('stack (2)');
      expect(service.listWorkspaces()).toHaveLength(2);
    });

    it('matches by name when the path differs, and flags a missing project until settled', async () => {
      const file = await exported();
      file.members[0]!.project.path = '/other/machine/db';
      file.members[1]!.project = { name: 'gone', path: '/x/gone' };
      const check = service.checkImport({ file });
      expect(check.report.members.map((member) => member.match)).toEqual([
        'by_name',
        'missing',
        'matched',
      ]);
      expect(check.report.issues).toEqual([{ code: 'project_missing', key: 'n2' }]);
      expect(check.report.warnings.map((warning) => warning.code)).toContain(
        'project_matched_by_name',
      );
      expect(check.report.members[1]?.candidates.length).toBeGreaterThan(0);
      expect(check.create).toBeNull();

      const skipped = service.importWorkspace({ file, resolutions: { n2: { skip: true } } });
      expect(skipped.report.canApply).toBe(true);
      expect(skipped.created?.members).toHaveLength(2);
      expect(skipped.created?.dependencies).toHaveLength(0);
      expect(skipped.report.warnings.map((warning) => warning.code)).toContain('member_skipped');
    });

    it('lets the user choose the project of an unmatched node and rejects an unknown choice', async () => {
      const file = await exported();
      file.members[1]!.project = { name: 'gone', path: '/x/gone' };
      const target = projects.listProjects().find((project) => project.name === 'web')!;
      const ok = service.importWorkspace({ file, resolutions: { n2: { projectId: target.id } } });
      expect(ok.created?.members[1]?.projectId).toBe(target.id);
      // The action of that name does not exist in the chosen project: imported without it.
      expect(ok.created?.members[1]?.actionId).toBeNull();
      expect(ok.report.warnings.map((warning) => warning.code)).toContain('action_missing');
      const bad = service.checkImport({
        file,
        name: 'other',
        resolutions: { n2: { projectId: 'nope' } },
      });
      expect(bad.report.issues).toContainEqual({ code: 'resolution_invalid', key: 'n2' });
    });

    it('reports an ambiguous project instead of guessing', async () => {
      const file = await exported();
      file.members[0]!.project.path = '/other/db';
      const twin = join(directory, 'twin');
      await mkdir(twin, { recursive: true });
      projects.createProject({ name: 'db', path: twin });
      const check = service.checkImport({ file });
      expect(check.report.members[0]?.match).toBe('ambiguous');
      expect(check.report.members[0]?.candidates).toHaveLength(2);
      expect(check.report.issues).toContainEqual({ code: 'project_ambiguous', key: 'n1' });
    });

    it('refuses cycles, bad references, duplicates and newer versions', async () => {
      const file = await exported();
      const bad: WorkspaceExportFile = {
        ...file,
        members: [...file.members, { ...file.members[0]!, key: 'n1' }],
        dependencies: [
          ...file.dependencies,
          { member: 'n1', dependsOn: 'n3' },
          { member: 'n1', dependsOn: 'zzz' },
          { member: 'n2', dependsOn: 'n2' },
          { member: 'n2', dependsOn: 'n1' },
        ],
      };
      const codes = service
        .checkImport({ file: bad, name: 'fresh' })
        .report.issues.map((issue) => issue.code);
      expect(codes).toEqual(
        expect.arrayContaining([
          'duplicate_key',
          'cycle',
          'unknown_key',
          'self_dependency',
          'duplicate_dependency',
        ]),
      );
      const cycle = service
        .checkImport({ file: bad, name: 'fresh' })
        .report.issues.find((issue) => issue.code === 'cycle');
      expect(cycle?.cycle?.[0]).toBe(cycle?.cycle?.at(-1));
      const newer = service.checkImport({
        file: { ...file, version: WORKSPACE_EXPORT_VERSION + 1 },
      });
      expect(newer.report.issues).toEqual([
        { code: 'unsupported_version', version: WORKSPACE_EXPORT_VERSION + 1 },
      ]);
      expect(service.importWorkspace({ file: bad, name: 'fresh' }).created).toBeNull();
      expect(service.listWorkspaces()).toHaveLength(0);
    });

    it('refuses a file with nothing left to import', async () => {
      const file = await exported();
      const skip = Object.fromEntries(
        file.members.map((member) => [member.key, { skip: true as const }]),
      );
      expect(service.checkImport({ file, resolutions: skip }).report.issues).toEqual([
        { code: 'no_members' },
      ]);
    });
  });

  it('normalizes paths across separators and case', () => {
    expect(normalizePath('C:\\Work\\App\\')).toBe('c:/work/app');
    expect(normalizePath(' /home/u/app/ ')).toBe('/home/u/app');
  });
});
