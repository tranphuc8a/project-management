import type {
  WorkspaceDetailDto,
  WorkspaceExportFile,
  WorkspaceImportReportDto,
  WorkspacePlanDto,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';
import { expectApiError, OrchestrationHelper } from '../helpers/orchestration';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

describe('workspace plan / export / import routes', () => {
  let fixture: ApiFixture;
  let helper: OrchestrationHelper;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture({ maxConcurrentExecutions: 4 });
    helper = await OrchestrationHelper.create(fixture);
  });

  afterEach(async () => {
    await fixture.close();
    await helper.cleanup();
  });

  /** db <- api (on_success); env override on db to prove it is never exported. */
  async function build(name = 'Stack') {
    const created = await api('POST', '/api/v1/workspaces', { name, maxConcurrency: 2 });
    expect(created.statusCode, created.body).toBe(201);
    const workspaceId = created.json().data.id as string;
    const projects = { db: await helper.addProject('p-db'), api: await helper.addProject('p-api') };
    const actions = {
      db: await helper.addAction(projects.db, 'run-db', helper.serviceScript('db', [])),
      api: await helper.addAction(projects.api, 'run-api', helper.serviceScript('api', ['db'])),
    };
    const put = await api('PUT', `/api/v1/workspaces/${workspaceId}/graph`, {
      members: [
        {
          id: 'm-db',
          projectId: projects.db,
          actionId: actions.db,
          envOverrides: { TOKEN: 'sekret-1' },
        },
        { id: 'm-api', projectId: projects.api, actionId: actions.api, retry: { maxAttempts: 2 } },
      ],
      dependencies: [{ memberId: 'm-api', dependsOnMemberId: 'm-db', condition: 'on_success' }],
    });
    expect(put.statusCode, put.body).toBe(200);
    return { workspaceId, projects, actions };
  }

  it('POST /plan returns steps, waves and estimates, starts nothing', async () => {
    const { workspaceId } = await build();
    const response = await api('POST', `/api/v1/workspaces/${workspaceId}/plan`, {});
    expect(response.statusCode, response.body).toBe(200);
    const plan = response.json().data as WorkspacePlanDto;
    expect(plan.steps.map((step) => step.memberId)).toEqual(['m-db', 'm-api']);
    expect(plan.waves).toEqual([['m-db'], ['m-api']]);
    expect(plan.estimatedMs).toBeNull();
    expect(plan.maxConcurrency).toBe(2);
    expect(plan.steps[1]?.maxAttempts).toBe(2);
    const runs = await api('GET', `/api/v1/workspaces/${workspaceId}/runs`);
    expect(runs.json().data).toEqual([]);
  });

  it('POST /plan validates its body and the scope, and 404s an unknown workspace', async () => {
    const { workspaceId } = await build();
    const scoped = await api('POST', `/api/v1/workspaces/${workspaceId}/plan`, {
      operation: 'stop',
      scope: { memberIds: ['m-api'] },
    });
    expect(scoped.statusCode, scoped.body).toBe(200);
    expect((scoped.json().data as WorkspacePlanDto).steps.map((step) => step.memberId)).toEqual([
      'm-api',
    ]);
    expectApiError(
      await api('POST', `/api/v1/workspaces/${workspaceId}/plan`, { operation: 'bogus' }),
      400,
      'VALIDATION_FAILED',
    );
    const unknownMember = await api('POST', `/api/v1/workspaces/${workspaceId}/plan`, {
      scope: { memberIds: ['nope'] },
    });
    expect(unknownMember.statusCode).toBe(404);
    expect((await api('POST', '/api/v1/workspaces/nope/plan', {})).statusCode).toBe(404);
  });

  it('GET /export carries the configuration only', async () => {
    const { workspaceId, projects } = await build();
    const response = await api('GET', `/api/v1/workspaces/${workspaceId}/export`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).not.toContain('sekret-1');
    expect(response.body).not.toContain(workspaceId);
    expect(response.body).not.toContain(projects.db);
    const file = response.json().data as WorkspaceExportFile;
    expect(file.format).toBe('dwp.workspace-graph');
    expect(file.members.map((member) => member.project.name)).toEqual(['p-db', 'p-api']);
    expect(file.members[0]?.envOverrideKeys).toEqual(['TOKEN']);
    expect((await api('GET', '/api/v1/workspaces/nope/export')).statusCode).toBe(404);
  });

  it('import: check reports, apply creates a new workspace, a repeat is refused (no overwrite)', async () => {
    const { workspaceId } = await build();
    const file = (await api('GET', `/api/v1/workspaces/${workspaceId}/export`)).json()
      .data as WorkspaceExportFile;

    const clash = await api('POST', '/api/v1/workspaces/import', { file, mode: 'check' });
    expect(clash.statusCode, clash.body).toBe(200);
    const clashReport = clash.json().data as WorkspaceImportReportDto;
    expect(clashReport.canApply).toBe(false);
    expect(clashReport.issues.map((issue) => issue.code)).toEqual(['name_conflict']);

    const blocked = await api('POST', '/api/v1/workspaces/import', { file, mode: 'apply' });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.details.report.issues[0].code).toBe('name_conflict');

    const ok = await api('POST', '/api/v1/workspaces/import', {
      file,
      mode: 'apply',
      name: 'Copy',
    });
    expect(ok.statusCode, ok.body).toBe(201);
    const imported = ok.json().data as {
      workspace: WorkspaceDetailDto;
      report: WorkspaceImportReportDto;
    };
    expect(imported.workspace.workspace.name).toBe('Copy');
    expect(imported.workspace.workspace.maxConcurrency).toBe(2);
    expect(imported.workspace.members).toHaveLength(2);
    expect(imported.workspace.members[0]?.envOverrideKeys).toEqual([]);
    expect(imported.workspace.dependencies[0]?.condition).toBe('on_success');
    expect(imported.report.warnings.map((warning) => warning.code)).toEqual([
      'env_overrides_dropped',
    ]);

    const list = await api('GET', '/api/v1/workspaces');
    expect((list.json().data as { name: string }[]).map((item) => item.name).sort()).toEqual([
      'Copy',
      'Stack',
    ]);
  });

  it('import: a malformed file is a validation error, a missing project is reported', async () => {
    expectApiError(
      await api('POST', '/api/v1/workspaces/import', { file: { format: 'nope' }, mode: 'check' }),
      400,
      'VALIDATION_FAILED',
    );
    const file: WorkspaceExportFile = {
      format: 'dwp.workspace-graph',
      version: 1,
      workspace: { name: 'Elsewhere' },
      members: [{ key: 'a', project: { name: 'not-here', path: '/nowhere' } }],
      dependencies: [],
    };
    const check = await api('POST', '/api/v1/workspaces/import', { file, mode: 'check' });
    const report = check.json().data as WorkspaceImportReportDto;
    expect(report.canApply).toBe(false);
    expect(report.issues).toEqual([{ code: 'project_missing', key: 'a' }]);
    const skipped = await api('POST', '/api/v1/workspaces/import', {
      file,
      mode: 'apply',
      resolutions: { a: { skip: true } },
    });
    expect(skipped.statusCode).toBe(422);
    expect(skipped.json().error.details.report.issues[0].code).toBe('no_members');
  });
});
