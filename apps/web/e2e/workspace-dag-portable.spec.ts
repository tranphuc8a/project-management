import type { Route } from '@playwright/test';
import { expect, test, type Page } from '@playwright/test';
import type {
  WorkspaceExportFile,
  WorkspaceImportReportDto,
  WorkspacePlanDto,
} from '@dwp/contracts';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
} from './support';
import { DAG_WS, openCanvas, smallGraph, type DagSeed } from './workspace-dag-support';
import { WorkspacesWorkflowsApi } from './workspaces-workflows-support';

// Workspace DAG dry-run ("Xem trước") and JSON export/import (FB-D7a), all against the mocked API:
// the plan dialog, the export download, an import with a missing project that the user settles,
// axe in both themes and a narrow screen. The mock answers the three new endpoints itself (the
// shared workspaces mock does not know them).

test.describe.configure({ timeout: 90_000 });

const PLAN: WorkspacePlanDto = {
  workspaceId: DAG_WS,
  operation: 'start',
  graphRevision: 1,
  steps: [
    { memberId: 'db', layer: 0, waveEstimate: 0, estimatedMs: 4_000, maxAttempts: 1 },
    { memberId: 'cache', layer: 0, waveEstimate: 0, estimatedMs: null, maxAttempts: 2 },
    { memberId: 'api', layer: 1, waveEstimate: 1, estimatedMs: 2_000, maxAttempts: 1 },
    { memberId: 'worker', layer: 1, waveEstimate: 1, estimatedMs: null, maxAttempts: 1 },
    { memberId: 'web', layer: 2, waveEstimate: 2, estimatedMs: 1_000, maxAttempts: 1 },
  ],
  waves: [['db', 'cache'], ['api', 'worker'], ['web']],
  skipped: [{ memberId: 'alert', reason: 'on_failure_only' }],
  warnings: [{ code: 'out_of_scope_dependency', memberId: 'api', dependsOnMemberId: 'db' }],
  criticalPath: ['db', 'api', 'web'],
  estimatedMs: null,
  unknownEstimates: 2,
  maxConcurrency: 2,
  failurePolicy: 'fail_fast',
};

const FILE: WorkspaceExportFile = {
  format: 'dwp.workspace-graph',
  version: 1,
  workspace: { name: 'Stack imported', maxConcurrency: 2 },
  members: [
    { key: 'n1', project: { name: 'svc-db', path: '/x/db' }, actionName: 'Run' },
    {
      key: 'n2',
      project: { name: 'gone-api', path: '/x/gone' },
      actionName: 'Run',
      envOverrideKeys: ['TOKEN'],
    },
  ],
  dependencies: [{ member: 'n2', dependsOn: 'n1' }],
};

class PortableApi extends WorkspacesWorkflowsApi {
  plans: unknown[] = [];
  imports: { mode: string; body: Record<string, unknown> }[] = [];
  plan: WorkspacePlanDto = PLAN;
  exported: WorkspaceExportFile = FILE;

  override async handle(route: Route) {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    const method = request.method();
    const ok = (data: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ data }) });
    if (method === 'POST' && path === `/workspaces/${DAG_WS}/plan`) {
      const body = JSON.parse(request.postData() ?? '{}') as { operation?: string };
      this.plans.push(body);
      return ok(
        body.operation === 'stop'
          ? {
              ...this.plan,
              operation: 'stop',
              steps: [...this.plan.steps].reverse(),
              waves: [...this.plan.waves].reverse(),
              skipped: [],
              warnings: [],
              criticalPath: [],
              estimatedMs: null,
            }
          : this.plan,
      );
    }
    if (method === 'GET' && path === `/workspaces/${DAG_WS}/export`) return ok(this.exported);
    if (method === 'POST' && path === '/workspaces/import') {
      const body = JSON.parse(request.postData() ?? '{}') as {
        mode: string;
        name?: string;
        file: WorkspaceExportFile;
        resolutions?: Record<string, { skip?: true; projectId?: string }>;
      };
      this.imports.push({ mode: body.mode, body });
      const report = this.report(body);
      if (body.mode === 'check') return ok(report);
      if (!report.canApply) {
        return route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'VALIDATION_FAILED',
              message: 'blocked',
              details: { errorCode: 'WORKSPACE_GRAPH_INVALID', report },
            },
          }),
        });
      }
      return ok(
        {
          workspace: {
            workspace: { id: 'ws-imported', name: report.name },
            members: [],
            dependencies: [],
          },
          report,
        },
        201,
      );
    }
    return super.handle(route);
  }

  private report(body: {
    name?: string;
    file: WorkspaceExportFile;
    resolutions?: Record<string, { skip?: true; projectId?: string }>;
  }): WorkspaceImportReportDto {
    const name = body.name ?? body.file.workspace.name;
    const resolved = body.resolutions?.n2;
    const members: WorkspaceImportReportDto['members'] = body.file.members.map((member) => {
      const base = {
        key: member.key,
        label: null,
        project: member.project,
        actionName: member.actionName ?? null,
        actionId: null,
        actionMissing: false,
        envOverrideKeys: member.envOverrideKeys ?? [],
      };
      const candidates = [
        { id: 'p-db', name: 'svc-db', path: '/x/db' },
        { id: 'p-api', name: 'svc-api', path: '/x/api' },
      ];
      if (member.key === 'n1') {
        return { ...base, match: 'matched', projectId: 'p-db', candidates: [] };
      }
      if (resolved?.skip) return { ...base, match: 'skipped', projectId: null, candidates };
      if (resolved?.projectId) {
        return { ...base, match: 'chosen', projectId: resolved.projectId, candidates };
      }
      return { ...base, match: 'missing', projectId: null, candidates };
    });
    const unresolved = body.file.members.some((member) => member.key === 'n2') && !resolved;
    return {
      canApply: !unresolved && name !== 'dag-demo',
      name,
      members,
      dependencyCount: resolved?.projectId ? 1 : 0,
      issues: [
        ...(unresolved ? [{ code: 'project_missing' as const, key: 'n2' }] : []),
        ...(name === 'dag-demo' ? [{ code: 'name_conflict' as const, name }] : []),
      ],
      warnings: [
        { code: 'env_overrides_dropped', key: 'n2', params: { n: 1 } },
        ...(resolved?.skip ? [{ code: 'member_skipped' as const, key: 'n2' }] : []),
      ],
    };
  }
}

function portableApi(seed: DagSeed = smallGraph()): PortableApi {
  const api = new PortableApi(seed.projects);
  api.seedWorkspace(DAG_WS, 'dag-demo', seed.members, seed.dependencies, 'Workspace de thu.');
  return api;
}

const dialog = (page: Page) => page.getByRole('dialog');

async function openPlan(page: Page, api: PortableApi) {
  await openCanvas(page, api, { realtime: false });
  const button = page.getByRole('button', { name: 'Xem trước' });
  await button.click();
  await expect(dialog(page)).toBeVisible();
  return button;
}

async function chooseFile(page: Page, file: object | string) {
  await page.getByTestId('dag-import-file').setInputFiles({
    name: 'stack.dwp-workspace.json',
    mimeType: 'application/json',
    buffer: Buffer.from(typeof file === 'string' ? file : JSON.stringify(file)),
  });
}

test.describe('workspace plan dialog (mocked API)', () => {
  test('lists waves, skipped nodes and notes, says why there is no estimate, and Esc gives the focus back', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = portableApi();
    const button = await openPlan(page, api);

    await expect(dialog(page)).toContainText('Xem trước lần chạy');
    await expect(page.getByTestId('dag-plan-summary')).toHaveText('5 bước, chia 3 đợt');
    await expect(page.getByTestId('dag-plan-estimate')).toContainText('Chưa ước tính được');
    await expect(page.getByTestId('dag-plan-estimate')).toContainText('2 bước');
    const waves = page.getByTestId('dag-plan-waves').getByRole('listitem', { name: /^Đợt/ });
    await expect(waves).toHaveCount(3);
    await expect(waves.first()).toContainText('svc-db');
    await expect(waves.first()).toContainText('thử tối đa 2 lần');
    await expect(waves.first()).toContainText('khoảng 4');
    await expect(waves.nth(2)).toContainText('svc-web');
    await expect(page.getByTestId('dag-plan-skipped')).toContainText('svc-alert');
    await expect(page.getByTestId('dag-plan-skipped')).toContainText(
      'chỉ chạy khi node trước nó lỗi',
    );
    await expect(page.getByTestId('dag-plan-warnings')).toContainText('ngoài phạm vi');
    await expect(page.getByTestId('dag-plan-critical')).toContainText(
      'svc-db · Run → svc-api · Run → svc-web · Run',
    );
    expect(api.plans).toEqual([{ operation: 'start' }]);

    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(button).toBeFocused();
    expect(errors).toEqual([]);
  });

  test('shows the estimate only when the server has one, and the stop preview goes the other way', async ({
    page,
  }) => {
    const api = portableApi();
    api.plan = {
      ...PLAN,
      steps: PLAN.steps.map((step) => ({ ...step, estimatedMs: 3_000 })),
      estimatedMs: 9_000,
      unknownEstimates: 0,
    };
    await openPlan(page, api);
    await expect(page.getByTestId('dag-plan-estimate')).toContainText('Ước tính khoảng');

    await dialog(page).locator('label', { hasText: 'Dừng' }).click();
    await expect(page.getByTestId('dag-plan-waves').getByRole('listitem').first()).toContainText(
      'svc-web',
    );
    await expect.poll(() => api.plans.length).toBe(2);
    expect(api.plans[1]).toEqual({ operation: 'stop' });
    await expect(dialog(page)).toContainText('Dừng theo thứ tự ngược');
  });

  test('a failed plan says so and can be retried', async ({ page }) => {
    const api = portableApi();
    let fail = true;
    await openCanvas(page, api, { realtime: false });
    await page.route(`**/api/v1/workspaces/${DAG_WS}/plan`, (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom' } }),
          })
        : route.fallback(),
    );
    await page.getByRole('button', { name: 'Xem trước' }).click();
    await expect(dialog(page).getByRole('alert')).toContainText('Không tính được kế hoạch');
    fail = false;
    await dialog(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByTestId('dag-plan-summary')).toBeVisible();
  });
});

test.describe('workspace export and import (mocked API)', () => {
  test('export downloads the configuration as a JSON file', async ({ page }) => {
    const api = portableApi();
    await openCanvas(page, api, { realtime: false });
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Xuất / nhập cấu hình đồ thị' }).click();
    await page.getByRole('menuitem', { name: /Xuất cấu hình/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('dag-demo.dwp-workspace.json');
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    const saved = JSON.parse(Buffer.concat(chunks).toString('utf8')) as WorkspaceExportFile;
    expect(saved.format).toBe('dwp.workspace-graph');
    expect(saved.members).toHaveLength(2);
    expect(JSON.stringify(saved)).not.toContain('TOKEN-VALUE');
  });

  test('import reports a missing project, the user skips the node, then it creates a new workspace', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = portableApi();
    await openCanvas(page, api, { realtime: false });
    await chooseFile(page, FILE);

    const importDialog = dialog(page);
    await expect(importDialog).toContainText('Nhập đồ thị từ file');
    await expect(page.getByTestId('dag-import-issues')).toContainText('Không có project nào');
    await expect(page.getByTestId('dag-import-row-n1')).toContainText('Khớp theo đường dẫn');
    await expect(page.getByTestId('dag-import-row-n2')).toContainText('Không tìm thấy project');
    await expect(page.getByTestId('dag-import-row-n2')).toContainText('TOKEN');
    await expect(
      importDialog.getByRole('button', { name: 'Nhập và tạo workspace' }),
    ).toBeDisabled();

    await importDialog.getByRole('combobox', { name: /Chọn project cho gone-api/ }).click();
    await page.getByTitle('Bỏ qua node này').click();
    await expect(page.getByTestId('dag-import-status')).toContainText('Sẵn sàng nhập');
    await expect(page.getByTestId('dag-import-issues')).toBeHidden();
    await expect(page.getByTestId('dag-import-warnings')).toContainText('bị bỏ qua');
    const apply = importDialog.getByRole('button', { name: 'Nhập và tạo workspace' });
    await expect(apply).toBeEnabled();
    await apply.click();

    await expect.poll(() => api.imports.filter((item) => item.mode === 'apply').length).toBe(1);
    const sent = api.imports.find((item) => item.mode === 'apply')?.body;
    expect(sent).toMatchObject({ resolutions: { n2: { skip: true } } });
    await expect(page).toHaveURL(/\/workspaces\/ws-imported/);
    expect(errors.filter((text) => !/404|ws-imported/.test(text))).toEqual([]);
  });

  test('a name that exists blocks the import until it is changed', async ({ page }) => {
    const api = portableApi();
    await openCanvas(page, api, { realtime: false });
    await chooseFile(page, {
      ...FILE,
      workspace: { name: 'dag-demo' },
      members: [FILE.members[0]],
      dependencies: [],
    });
    await expect(page.getByTestId('dag-import-issues')).toContainText('Đã có workspace tên');
    await dialog(page).getByLabel('Tên workspace mới').fill('dag-demo copy');
    await expect(page.getByTestId('dag-import-status')).toContainText('Sẵn sàng nhập', {
      timeout: 10_000,
    });
  });

  test('a file that is not JSON is refused with a message, no dialog', async ({ page }) => {
    const api = portableApi();
    await openCanvas(page, api, { realtime: false });
    await chooseFile(page, '{ not json');
    await expect(page.getByText('File không phải JSON hợp lệ')).toBeVisible();
    await expect(dialog(page)).toBeHidden();
    expect(api.imports).toEqual([]);
  });

  test('the import dialog closes with Esc and returns the focus to the menu', async ({ page }) => {
    const api = portableApi();
    await openCanvas(page, api, { realtime: false });
    await chooseFile(page, FILE);
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Xuất / nhập cấu hình đồ thị' })).toBeFocused();
  });
});

test.describe('plan and import accessibility', () => {
  for (const colorScheme of ['dark', 'light'] as const) {
    test(`${colorScheme}: no serious axe violations in the plan and import dialogs`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      const api = portableApi();
      await openPlan(page, api);
      await expect(page.getByTestId('dag-plan-summary')).toBeVisible();
      await expectNoSeriousAxeViolations(page, `plan ${colorScheme}`);
      await page.keyboard.press('Escape');
      await expect(dialog(page)).toBeHidden();

      await chooseFile(page, FILE);
      await expect(page.getByTestId('dag-import-row-n2')).toBeVisible();
      await expectNoSeriousAxeViolations(page, `import ${colorScheme}`);
    });
  }

  test('both dialogs fit a 390px screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = portableApi();
    await openPlan(page, api);
    await expect(page.getByTestId('dag-plan-summary')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'plan 390');
    await page.keyboard.press('Escape');
    await chooseFile(page, FILE);
    await expect(page.getByTestId('dag-import-row-n2')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'import 390');
    await expect(dialog(page).getByRole('button', { name: 'Hủy' })).toBeVisible();
  });
});
