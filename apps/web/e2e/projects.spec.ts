import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openFilters } from './list-support';
import {
  alpha,
  beta,
  captureRuntimeErrors,
  confirmStop,
  entry,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  gamma,
  installMock,
  makeExecution,
  MockApi,
  viewports,
} from './support';

test.describe('projects screens (mocked API)', () => {
  test('empty state offers import and navigates to the import screen', async ({ page }) => {
    const errors = captureRuntimeErrors(page);
    await installMock(page, new MockApi([]));
    await page.goto('/projects');
    await expect(page.getByText('Chưa có project nào')).toBeVisible();
    await page.getByRole('button', { name: 'Import Project' }).click();
    await expect(page).toHaveURL(/\/projects\/import$/);
    await expect(page.getByLabel('Đường dẫn tuyệt đối tới thư mục project')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('error state is visible and retry recovers', async ({ page }) => {
    const api = new MockApi([alpha]);
    api.listFailures = 1;
    await installMock(page, api);
    await page.goto('/projects');
    await expect(page.getByText('Không tải được danh sách project')).toBeVisible();
    await expect(page.getByText('Máy chủ gặp lỗi khi đọc danh sách.')).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('button', { name: 'alpha-web', exact: true })).toBeVisible();
  });

  test('search, filter, sort, group and flag mutations', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha, beta, gamma]));
    await installMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/projects');

    const rows = page.getByRole('table').first().locator('tbody tr');
    await expect(rows).toHaveCount(3);
    // Pinned project leads whatever the sort.
    await expect(rows.first()).toContainText('gamma-notes');

    await page.getByLabel('Tìm project').fill('beta');
    await expect(rows).toHaveCount(1);
    await expect(page.getByRole('status').filter({ hasText: '1/3 project' })).toBeVisible();
    await page.getByLabel('Tìm project').fill('zzz-no-match');
    await expect(page.getByText('Không có project khớp bộ lọc')).toBeVisible();
    await page.getByRole('button', { name: 'Xóa bộ lọc' }).click();
    await expect(rows).toHaveCount(3);

    // Filters, sort and grouping are one button; the dialog is a vertical form.
    const filters = await openFilters(page);
    await filters.getByLabel('Lọc theo trạng thái').click();
    await page.getByTitle('Yêu thích').click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('beta-api');
    await expect(page.getByRole('button', { name: 'Bỏ lọc Yêu thích' })).toBeVisible();
    await filters.getByLabel('Lọc theo trạng thái').click();
    await page.getByTitle('Tất cả').click();

    await filters.getByLabel('Lọc theo ngôn ngữ').click();
    await page.getByTitle('Python').click();
    await expect(rows).toHaveCount(1);
    await filters
      .getByLabel('Lọc theo ngôn ngữ')
      .locator('xpath=ancestor::div[contains(@class,"ant-select")]')
      .hover();
    await filters
      .getByLabel('Lọc theo ngôn ngữ')
      .locator('xpath=ancestor::div[contains(@class,"ant-select")]')
      .locator('.ant-select-clear')
      .click();
    await expect(rows).toHaveCount(3);

    await filters.getByLabel('Nhóm theo').click();
    await page.getByTitle('Nhóm theo ngôn ngữ').click();
    await expect(page.getByRole('heading', { name: /^Python/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^TypeScript/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Chưa rõ ngôn ngữ/ })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Ghim alpha-web' }).click();
    await expect.poll(() => api.calls('POST', /\/pin$/)).toHaveLength(1);
    expect(api.calls('POST', /\/projects\/p-alpha\/pin$/)[0]?.body).toEqual({ value: true });

    await expect(page.getByRole('button', { name: 'Yêu thích beta-api' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: 'Yêu thích beta-api' }).click();
    expect(api.calls('POST', /\/projects\/p-beta\/favorite$/)[0]?.body).toEqual({ value: false });

    await page.getByRole('button', { name: 'Thêm thao tác cho gamma-notes' }).click();
    await page.getByRole('menuitem', { name: 'Lưu trữ' }).click();
    await expect.poll(() => api.calls('POST', /\/projects\/p-gamma\/archive$/)).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'gamma-notes', exact: true })).toHaveCount(0);
    await (await openFilters(page)).getByRole('checkbox', { name: 'Hiện đã lưu trữ' }).check();
    await expect(page.getByRole('button', { name: 'gamma-notes', exact: true })).toBeVisible();
  });

  test('quick actions: run shows Stop, stop targets the returned execution id', async ({
    page,
  }) => {
    const api = new MockApi(structuredClone([alpha, beta]));
    await installMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/projects');

    await expect(page.getByRole('button', { name: 'Build alpha-web' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Build beta-api' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Run alpha-web' }).click();

    const stop = page.getByRole('button', { name: 'Dừng alpha-web' });
    await expect(stop).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run alpha-web' })).toHaveCount(0);
    // Other projects stay independent.
    await expect(page.getByRole('button', { name: 'Run beta-api' })).toBeVisible();

    await stop.click();
    await expect.poll(() => api.calls('POST', /\/executions\/exec-1\/cancel$/)).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Run alpha-web' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dừng alpha-web' })).toHaveCount(0);
  });

  test('quick actions: a fast-completing action leaves no stale Stop control', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.runResult = makeExecution({
      id: 'exec-fast',
      state: 'succeeded',
      output: [entry(1, 'stdout', 'done\n')],
      exitCode: 0,
      endedAt: 1_700_000_001_000,
      durationMs: 500,
    });
    await installMock(page, api);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Run alpha-web' }).click();
    await expect(page.getByText('Thành công')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dừng alpha-web' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Run alpha-web' })).toBeVisible();
    // Repeated start works and keeps the latest execution id.
    await page.getByRole('button', { name: 'Run alpha-web' }).click();
    await expect.poll(() => api.calls('POST', /\/actions\/a-alpha-run\/run$/)).toHaveLength(2);
    await expect(page.getByRole('button', { name: 'Dừng alpha-web' })).toHaveCount(0);
  });

  test('quick actions: a queued execution counts as active and Stop cancels it', async ({
    page,
  }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.runResult = makeExecution({ id: 'exec-q', state: 'queued', startedAt: null });
    await installMock(page, api);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Run alpha-web' }).click();
    await expect(page.getByText('Trong hàng đợi')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run alpha-web' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Dừng alpha-web' }).click();
    await expect.poll(() => api.calls('POST', /\/executions\/exec-q\/cancel$/)).toHaveLength(1);
    await expect(page.getByText('Đã hủy')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run alpha-web' })).toBeVisible();
  });

  test('quick actions: timed_out has its own label and releases the project', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.runResult = makeExecution({
      id: 'exec-timeout',
      state: 'timed_out',
      signal: 'SIGTERM',
      endedAt: 1_700_000_005_000,
      durationMs: 4500,
    });
    await installMock(page, api);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Run alpha-web' }).click();
    await expect(page.getByText('Quá thời gian')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dừng alpha-web' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Run alpha-web' })).toBeVisible();
  });

  test('quick actions: a conflicting run is reported and nothing is tracked', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.runConflict = true;
    await installMock(page, api);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Run alpha-web' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Action đang chạy hoặc đang chờ.' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run alpha-web' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dừng alpha-web' })).toHaveCount(0);
  });

  test('detail: output comes from the output endpoint and keeps stdout/stderr identity', async ({
    page,
  }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.runResult = makeExecution({
      id: 'exec-1',
      state: 'running',
      output: [entry(1, 'stdout', 'starting\n'), entry(2, 'stderr', 'warn: slow disk\n')],
    });
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Chạy Run' }).click();
    const log = page.getByRole('log', { name: 'Output' });
    await expect(log).toContainText('starting');
    await expect(log.locator('.is-stderr')).toContainText('warn: slow disk');
    await expect(log.locator('.is-stderr')).toContainText('stderr');
    await expect(log.locator('.is-stdout')).toContainText('stdout');
    await expect
      .poll(() => api.calls('GET', /\/executions\/exec-1\/output$/).length)
      .toBeGreaterThan(0);
    // Run answers with an ExecutionDto: no output is embedded and none is read from detail.
    const run = api.calls('POST', /\/actions\/a-alpha-run\/run$/);
    expect(run).toHaveLength(1);
    expect(run[0]?.body).toEqual({ mode: 'concurrent' });
  });

  test('detail: modules, actions, run output, stop and execution id survives navigation', async ({
    page,
  }) => {
    const api = new MockApi(structuredClone([alpha]));
    await installMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/projects');
    await page.getByRole('button', { name: 'alpha-web', exact: true }).click();
    await expect(page).toHaveURL(/\/projects\/p-alpha$/);
    await expect(page.getByRole('heading', { name: 'alpha-web', level: 2 })).toBeVisible();
    await expect(page.getByText('web-module')).toBeVisible();

    await page.getByRole('button', { name: 'Chạy Run' }).click();
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('starting');
    // Only the running action is locked; the project's other actions can still start.
    await expect(page.getByRole('button', { name: 'Chạy Run' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Chạy Build' })).toBeEnabled();

    // Leave and return: the tracked execution id is retained and Stop is still reachable.
    await page.getByRole('button', { name: 'Quay lại danh sách' }).click();
    await expect(page.getByRole('button', { name: 'Dừng alpha-web' })).toBeVisible();
    await page.getByRole('button', { name: 'alpha-web', exact: true }).click();
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await confirmStop(page, 'Run');
    await expect.poll(() => api.calls('POST', /\/executions\/exec-1\/cancel$/)).toHaveLength(1);
    await expect(page.getByText(/Kết thúc: đã hủy/)).toBeVisible();
  });

  test('quick actions: a failed Stop is reported and the Stop control stays', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.cancelFails = true;
    await installMock(page, api);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Run alpha-web' }).click();
    await page.getByRole('button', { name: 'Dừng alpha-web' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Không thể dừng tiến trình.' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dừng alpha-web' })).toBeVisible();
  });

  test('detail: deleting is blocked while an action is running', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Chạy Run' }).click();
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('starting');
    await page.getByRole('button', { name: 'Xóa record project' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xóa record project?' });
    await expect(dialog).toContainText('Đang có action chạy');
    await expect(dialog.getByRole('button', { name: 'Xóa record' })).toBeDisabled();
    expect(api.calls('DELETE', /./)).toHaveLength(0);
  });

  test('detail: deletion needs a consequence-specific confirmation', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Xóa record project' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xóa record project?' });
    await expect(dialog).toContainText('không bị xóa');
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    expect(api.calls('DELETE', /./)).toHaveLength(0);

    await page.getByRole('button', { name: 'Xóa record project' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Xóa record' }).click();
    await expect(page).toHaveURL(/\/projects$/);
    expect(api.calls('DELETE', /\/projects\/p-alpha$/)[0]?.body).toEqual({ confirm: true });
    await expect(page.getByText('Chưa có project nào')).toBeVisible();
  });

  test('detail: missing project shows a not-found state', async ({ page }) => {
    await installMock(page, new MockApi([]));
    await page.goto('/projects/p-missing');
    await expect(page.getByText('Không tìm thấy project')).toBeVisible();
  });

  const detectionBase = {
    name: 'imported-app',
    path: '/work/imported-app',
    language: 'JavaScript',
    framework: null,
    modules: [{ id: 'mod:web', name: 'web', path: 'apps/web', kind: 'service' }],
    warnings: [],
  };
  const suggestedActions = [
    {
      id: 'build:x',
      category: 'build',
      name: 'Build',
      executable: 'npm',
      args: ['run', 'build'],
      workingDirectory: '/work/imported-app',
      useShell: false,
    },
    {
      id: 'run:x',
      category: 'run',
      name: 'Run',
      executable: 'npm',
      args: ['run', 'dev'],
      workingDirectory: '/work/imported-app',
      useShell: false,
    },
  ];

  test('import: detect is explicit, read-only, and imports only selected suggestions', async ({
    page,
  }) => {
    const api = new MockApi([]);
    api.detection = { ...detectionBase, status: 'ready', actions: suggestedActions };
    await installMock(page, api);
    await page.goto('/projects/import');
    await page.getByLabel('Đường dẫn tuyệt đối tới thư mục project').fill('/work/imported-app');
    // Entering a path alone must not call the backend (the realtime client's POST /session is not
    // a project call).
    expect(api.calls('POST', /^\/(?!session$)/)).toHaveLength(0);
    await page.getByRole('button', { name: 'Phát hiện' }).click();
    await expect(page.getByText('Đã phát hiện project — chưa lưu gì')).toBeVisible();
    expect(api.calls('POST', /\/projects\/import$/)).toHaveLength(0);
    await expect(page.getByRole('checkbox', { name: /^Run/ })).not.toBeChecked();
    await expect(page.getByText(/Chưa chọn action nào/)).toBeVisible();

    await page.getByRole('checkbox', { name: /^Run/ }).check();
    await page.getByRole('checkbox', { name: /^web/ }).check();
    await page.getByRole('button', { name: 'Import project' }).click();
    await expect(page).toHaveURL(/\/projects\/p-imported$/);
    expect(api.calls('POST', /\/projects\/import$/)[0]?.body).toEqual({
      path: '/work/imported-app',
      accept: ['run:x', 'mod:web'],
    });
  });

  test('import: zero selected suggestions still imports with no accepted ids', async ({ page }) => {
    const api = new MockApi([]);
    api.detection = { ...detectionBase, status: 'ready', actions: suggestedActions };
    await installMock(page, api);
    await page.goto('/projects/import');
    await page.getByLabel('Đường dẫn tuyệt đối tới thư mục project').fill('/work/imported-app');
    await page.getByRole('button', { name: 'Phát hiện' }).click();
    await page.getByRole('button', { name: 'Import project' }).click();
    await expect(page).toHaveURL(/\/projects\/p-imported$/);
    expect(api.calls('POST', /\/projects\/import$/)[0]?.body).toEqual({
      path: '/work/imported-app',
      accept: [],
    });
  });

  test('import: duplicate points to the existing project via search', async ({ page }) => {
    const api = new MockApi([alpha]);
    api.detection = {
      ...detectionBase,
      path: '/work/alpha-web',
      status: 'duplicate',
      actions: [],
      modules: [],
    };
    await installMock(page, api);
    await page.goto('/projects/import');
    await page.getByLabel('Đường dẫn tuyệt đối tới thư mục project').fill('/work/alpha-web');
    await page.getByRole('button', { name: 'Phát hiện' }).click();
    await expect(page.getByText('Thư mục này đã được đăng ký')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Import project' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Xem project hiện có' }).click();
    await expect(page).toHaveURL(/\/projects\?search=/);
    await expect(page.getByLabel('Tìm project')).toHaveValue('/work/alpha-web');
    await expect(page.getByRole('button', { name: 'alpha-web', exact: true })).toBeVisible();
  });

  for (const status of ['conflict', 'unknown'] as const) {
    test(`import: ${status} never offers guessed actions; manual create has no actions`, async ({
      page,
    }) => {
      const api = new MockApi([]);
      api.detection = {
        ...detectionBase,
        status,
        actions: [],
        modules: [],
        warnings: ['Cần xác nhận thủ công.'],
      };
      await installMock(page, api);
      await page.goto('/projects/import');
      await page.getByLabel('Đường dẫn tuyệt đối tới thư mục project').fill('/work/imported-app');
      await page.getByRole('button', { name: 'Phát hiện' }).click();
      await expect(page.getByText('Cần xác nhận thủ công.')).toBeVisible();
      await expect(page.getByRole('checkbox')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Import project' })).toHaveCount(0);

      await page.getByLabel('Tên project').fill('Tên do tôi đặt');
      await page.getByRole('button', { name: 'Tạo project không có action' }).click();
      await expect(page).toHaveURL(/\/projects\/p-manual$/);
      expect(api.calls('POST', /\/projects\/import$/)).toHaveLength(0);
      expect(api.calls('POST', /^\/projects$/)[0]?.body).toEqual({
        name: 'Tên do tôi đặt',
        path: '/work/imported-app',
      });
    });
  }

  test('import: a rejected path shows a typed error and changes nothing', async ({ page }) => {
    const api = new MockApi([alpha]);
    api.detectError = {
      status: 403,
      code: 'PATH_NOT_ALLOWED',
      message: 'Đường dẫn không được phép.',
    };
    await installMock(page, api);
    await page.goto('/projects/import');
    await page.getByLabel('Đường dẫn tuyệt đối tới thư mục project').fill('/etc');
    await page.getByRole('button', { name: 'Phát hiện' }).click();
    await expect(page.getByText('Không thể phát hiện project')).toBeVisible();
    await expect(page.getByText('Đường dẫn không được phép.')).toBeVisible();
    expect(api.calls('POST', /\/projects\/import$/)).toHaveLength(0);
    expect(api.projects).toHaveLength(1);
  });

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`listing, import and detail: ${colorScheme} across viewports (overflow + axe)`, async ({
      page,
    }, testInfo) => {
      // 3 screens x 4 viewports, each with a full-page screenshot and an axe scan.
      test.setTimeout(180_000);
      const errors = captureRuntimeErrors(page);
      const api = new MockApi(structuredClone([alpha, beta, gamma]));
      api.detection = { ...detectionBase, status: 'ready', actions: suggestedActions };
      await installMock(page, api);
      await page.emulateMedia({ colorScheme });

      const screens: Array<{ name: string; path: string; ready: () => Promise<void> }> = [
        {
          name: 'listing',
          path: '/projects',
          ready: () =>
            expect(page.getByRole('button', { name: 'alpha-web', exact: true })).toBeVisible(),
        },
        {
          name: 'import',
          path: '/projects/import',
          ready: async () => {
            await page
              .getByLabel('Đường dẫn tuyệt đối tới thư mục project')
              .fill('/work/imported-app');
            await page.getByRole('button', { name: 'Phát hiện' }).click();
            await expect(page.getByRole('button', { name: 'Import project' })).toBeVisible();
          },
        },
        {
          name: 'detail',
          path: '/projects/p-alpha',
          ready: async () => {
            // After a reload the mock still reports the action as running, so Run is locked.
            const run = page.getByRole('button', { name: 'Chạy Run' });
            await expect(run).toBeVisible();
            if (await run.isEnabled()) await run.click();
            await expect(page.getByRole('log', { name: 'Output' })).toContainText('starting');
          },
        },
      ];

      for (const screen of screens) {
        for (const viewport of viewports) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto(screen.path);
          await screen.ready();
          const label = `${screen.name}/${colorScheme}/${viewport.name}`;
          await expectNoHorizontalOverflow(page, label);
          const fileName = `${label.replaceAll('/', '-')}.png`;
          // UX_EVIDENCE_DIR stores review evidence in the repository; otherwise keep it in test output.
          const shot = process.env.UX_EVIDENCE_DIR
            ? join(process.env.UX_EVIDENCE_DIR, fileName)
            : testInfo.outputPath(`screenshots/${fileName}`);
          await mkdir(dirname(shot), { recursive: true });
          await page.screenshot({ path: shot, fullPage: true });
          await expectNoSeriousAxeViolations(page, label);
        }
      }
      expect(errors).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// Real server: detect → review → import → run → stop → delete record, files preserved.
// ---------------------------------------------------------------------------

test.describe('projects journey (real server)', () => {
  let projectDir: string;

  test.beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), 'dwp-e2e-project-'));
    await writeFile(
      join(projectDir, 'package.json'),
      JSON.stringify({
        name: 'e2e-journey',
        scripts: {
          build: 'node -e "console.log(\'built-ok\')"',
          dev: 'node -e "console.log(\'serving-ready\'); setInterval(() => {}, 1000)"',
        },
      }),
    );
  });

  test.afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  test('SC-001/SC-002: import, run, stop and delete the record while files stay', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const manifestBefore = await readFile(join(projectDir, 'package.json'), 'utf8');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/projects/import');

    // SC-001 interactions (import page → successful run): path, detect, select Run, import, Run.
    const started = Date.now();
    let interactions = 0;
    await page.getByLabel('Đường dẫn tuyệt đối tới thư mục project').fill(projectDir);
    interactions += 1;
    await page.getByRole('button', { name: 'Phát hiện' }).click();
    interactions += 1;
    await expect(page.getByText('Đã phát hiện project — chưa lưu gì')).toBeVisible();
    await page.getByRole('checkbox', { name: /^Run/ }).check();
    interactions += 1;
    await page.getByRole('button', { name: 'Import project' }).click();
    interactions += 1;
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);
    await page.getByRole('button', { name: 'Chạy Run' }).click();
    interactions += 1;
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('serving-ready', {
      timeout: 20_000,
    });
    const elapsed = Date.now() - started;
    expect(interactions).toBeLessThanOrEqual(8);
    expect(elapsed).toBeLessThan(60_000);
    test.info().annotations.push({
      type: 'SC-001',
      description: `${interactions} interactions, ${elapsed} ms`,
    });
    await expect(page.getByText('Đang chạy').first()).toBeVisible();

    // SC-002: Stop is one action from the listing.
    await page.getByRole('button', { name: 'Quay lại danh sách' }).click();
    // Scoped to this project: the e2e database is shared with other specs.
    await expect(page.getByRole('button', { name: 'Dừng e2e-journey' })).toBeVisible();
    await page.getByRole('button', { name: 'Dừng e2e-journey' }).click();
    await expect(page.getByRole('button', { name: 'Run e2e-journey' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole('button', { name: 'Dừng e2e-journey' })).toHaveCount(0);

    // Delete the record (detail → confirm) and verify files remain untouched.
    await page.getByRole('button', { name: 'e2e-journey', exact: true }).click();
    await expect(page.getByText(/Kết thúc: đã hủy/)).toBeVisible();
    await page.getByRole('button', { name: 'Xóa record project' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Xóa record' }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByRole('button', { name: 'e2e-journey', exact: true })).toHaveCount(0);
    expect(await readFile(join(projectDir, 'package.json'), 'utf8')).toBe(manifestBefore);

    // The same directory can be detected again as a fresh project after record deletion.
    await page.goto('/projects/import');
    await page.getByLabel('Đường dẫn tuyệt đối tới thư mục project').fill(projectDir);
    await page.getByRole('button', { name: 'Phát hiện' }).click();
    await expect(page.getByText('Đã phát hiện project — chưa lưu gì')).toBeVisible();
    // The only expected console error is the one 401 that triggers the local-session bootstrap.
    expect(errors.filter((error) => !error.includes('401 (Unauthorized)'))).toEqual([]);
  });

  test('a rejected local path surfaces a typed error and leaves the list unchanged', async ({
    page,
  }) => {
    await page.goto('/projects/import');
    await page
      .getByLabel('Đường dẫn tuyệt đối tới thư mục project')
      .fill(join(projectDir, 'does-not-exist'));
    await page.getByRole('button', { name: 'Phát hiện' }).click();
    await expect(page.getByText('Không thể phát hiện project')).toBeVisible();
    await page.goto('/projects');
    await expect(page.getByRole('button', { name: 'e2e-journey', exact: true })).toHaveCount(0);
  });
});
